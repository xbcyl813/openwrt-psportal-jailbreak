'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require fs';
'require ui';

/* Session-aware UCI commit: rpcd stores browser edits under a per-session
 * directory (/tmp/run/rpcd/uci-<sid>/), so shell `/sbin/uci commit` from
 * file.exec sees an empty staging area and silently does nothing. */
var callUciCommit = rpc.declare({ object: 'uci', method: 'commit', params: ['config'] });

/* Excluded from public-source packages; can be uploaded from the LuCI page.
 * Ordered as displayed in the Runtime Assets tab: keys first, then APKs. */
var ASSET_FILES = [
	{ name: 'adbkey',               group: 'keys' },
	{ name: 'adbkey.pub',           group: 'keys' },
	{ name: 'leaf_key.pem',         group: 'keys' },
	{ name: 'server.pem',           group: 'keys' },
	{ name: 'vulcan-launcher.apk',  group: 'apks', app: 'vulcan' },
	{ name: 'psportal-console.apk', group: 'apks', optional: true, app: 'console' }
];
/* Multiple of 3 so each base64 chunk decodes standalone without padding. */
var ASSET_CHUNK_SIZE = 6144;

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('psportal'),
			uci.load('network').catch(function() { return null; }),
			uci.load('dhcp').catch(function() { return null; }),
			uci.load('switch2-block').catch(function() { return null; }),
			fs.stat('/sbin/fw4').then(function() { return true; }).catch(function() {
				return fs.stat('/usr/sbin/fw4').then(function() { return true; }).catch(function() { return false; });
			}),
			Promise.all(ASSET_FILES.map(function(entry) {
				return L.resolveDefault(fs.stat('/usr/share/psportal/' + entry.name), null);
			})),
			fs.read('/tmp/psportal/wake-app-labels.json').then(function(res) {
				/* LuCI fs.read() resolves to the file content string, not an RPC {data} object */
				var text = (typeof res === 'string') ? res : ((res && res.data) || '');
				try { return JSON.parse(text || '{}') || {}; }
				catch (e) { return {}; }
			}).catch(function() { return {}; }),
			fs.exec('/usr/bin/psportal-apk-update', ['--app', 'all', '--status']).then(function(res) {
				try { return JSON.parse((res && res.stdout || '').trim() || '{}') || {}; }
				catch (e) { return {}; }
			}).catch(function() { return {}; })
		]);
	},

	detectNetworkDefaults: function() {
		var rawIp = uci.get('network', 'lan', 'ipaddr') || '';
		if (Array.isArray(rawIp)) {
			rawIp = rawIp[0] || '';
		}
		var lanIp = String(rawIp).trim().split(' ')[0].split('/')[0];
		var prefix = '';
		var spoofIp = '';

		if (lanIp.split('.').length === 4) {
			prefix = lanIp.split('.').slice(0, 3).join('.');
			var sw2Installed = (uci.sections('switch2-block', 'global') || []).length > 0;
			var sw2Ip = uci.get('switch2-block', 'global', 'spoof_ip') || '';
			var used = [lanIp, sw2Ip];
			var netSections = uci.sections('network');
			for (var i = 0; i < netSections.length; i++) {
				var ipaddr = netSections[i] && netSections[i].ipaddr;
				if (Array.isArray(ipaddr)) ipaddr = ipaddr[0];
				if (ipaddr) used.push(String(ipaddr).split(' ')[0].split('/')[0]);
			}
			/* Match psportal-setup: avoid .254 when switch2-block is installed */
			var n = sw2Installed ? 253 : 254;
			while (n >= 240) {
				var cand = prefix + '.' + n;
				if (used.indexOf(cand) === -1) {
					spoofIp = cand;
					break;
				}
				n--;
			}
		}

		return { lanIp: lanIp, spoofIp: spoofIp, prefix: prefix };
	},

	getOptionRow: function(rootEl, optionName) {
		if (!rootEl) return null;
		var widget = rootEl.querySelector('[data-widget-id*="cbid.psportal.global.' + optionName + '"], [id*="cbid.psportal.global.' + optionName + '"]');
		if (!widget) return null;
		return widget.closest('.cbi-value') || widget.parentElement;
	},

	setRowInteractive: function(rowEl, active) {
		if (!rowEl) return;
		rowEl.style.opacity = active ? '1' : '0.48';
		var controls = rowEl.querySelectorAll('input, select, textarea, button');
		for (var i = 0; i < controls.length; i++) {
			controls[i].disabled = !active;
		}
	},

	setButtonDisabledState: function(btn, disabled) {
		if (!btn) return;
		btn.disabled = !!disabled;
		if (disabled) {
			btn.setAttribute('disabled', 'disabled');
			btn.style.opacity = '0.5';
			btn.style.cursor = 'not-allowed';
		} else {
			btn.removeAttribute('disabled');
			btn.style.opacity = '';
			btn.style.cursor = '';
		}
	},

	hasUnsavedConfig: function(opts) {
		var self = this;
		var savedEnabled = uci.get('psportal', 'global', 'enabled') || '0';
		var savedMac = uci.get('psportal', 'global', 'portal_mac') || '';
		var savedLan = uci.get('psportal', 'global', 'lan_ip') || '';
		var savedSpoof = uci.get('psportal', 'global', 'spoof_ip') || '';
		var savedPortal = uci.get('psportal', 'global', 'portal_ip') || '';
		var savedBlockWan = uci.get('psportal', 'global', 'block_wan') || '1';
		var savedNetMode = uci.get('psportal', 'global', 'net_mode') || 'block_wan';
		var savedFwMode = uci.get('psportal', 'global', 'fw_mode') || 'nftables_d';
		var savedAutoLauncher = uci.get('psportal', 'global', 'auto_install_launcher') || '0';
		var savedAutoConsole = uci.get('psportal', 'global', 'auto_install_console') || '0';
		var savedWakeApp = self.wakeAppCurrentValue('global');
		var savedGateOnReady = uci.get('psportal', 'global', 'gate_on_ready') || '1';
		var savedRegionUc4 = uci.get('psportal', 'global', 'region_uc4') || '0';

		var curEnabled = opts.enableOpt ? opts.enableOpt.formvalue('global') : savedEnabled;
		var curMac = opts.macOpt ? opts.macOpt.formvalue('global') : savedMac;
		var curLan = opts.lanOpt ? opts.lanOpt.formvalue('global') : savedLan;
		var curSpoof = opts.spoofOpt ? opts.spoofOpt.formvalue('global') : savedSpoof;
		var curPortal = opts.portalOpt ? opts.portalOpt.formvalue('global') : savedPortal;
		var curBlockWan = opts.blockWanOpt ? opts.blockWanOpt.formvalue('global') : savedBlockWan;
		var curNetMode = opts.netModeOpt ? (opts.netModeOpt.formvalue('global') || savedNetMode) : savedNetMode;
		var curFwMode = opts.fwModeOpt ? (opts.fwModeOpt.formvalue('global') || savedFwMode) : savedFwMode;
		var curAutoLauncher = String(opts.autoLauncherOpt ? opts.autoLauncherOpt.formvalue('global') : savedAutoLauncher);
		var curAutoConsole = String(opts.autoConsoleOpt ? opts.autoConsoleOpt.formvalue('global') : savedAutoConsole);
		var formWakeApp = opts.wakeAppOpt ? opts.wakeAppOpt.formvalue('global') : null;
		var curWakeApp = (formWakeApp === null || formWakeApp === undefined || formWakeApp === '')
			? savedWakeApp : String(formWakeApp);
		var curGateOnReady = String(opts.gateOnReadyOpt ? opts.gateOnReadyOpt.formvalue('global') : savedGateOnReady);
		var curRegionUc4 = String(opts.regionUc4Opt ? opts.regionUc4Opt.formvalue('global') : savedRegionUc4);

		var changes = uci.changes();
		var hasPending = changes && changes['psportal'] && Object.keys(changes['psportal']).length > 0;

		return !!(
			hasPending ||
			curEnabled !== savedEnabled ||
			curMac !== savedMac ||
			curLan !== savedLan ||
			curSpoof !== savedSpoof ||
			curPortal !== savedPortal ||
			curBlockWan !== savedBlockWan ||
			curNetMode !== savedNetMode ||
			curFwMode !== savedFwMode ||
			curAutoLauncher !== savedAutoLauncher ||
			curAutoConsole !== savedAutoConsole ||
			curWakeApp !== savedWakeApp ||
			curGateOnReady !== savedGateOnReady ||
			curRegionUc4 !== savedRegionUc4
		);
	},

	wakeAppCurrentValue: function(section_id) {
		var sid = section_id || 'global';
		if (uci.get('psportal', sid, 'wake_target_enable') === '0') return 'off';
		var mode = uci.get('psportal', sid, 'wake_target') || 'auto';
		if (mode === 'custom') {
			return String(uci.get('psportal', sid, 'wake_custom_activity') || '').trim() || 'auto';
		}
		if (mode === 'console') {
			return String(uci.get('psportal', sid, 'console_activity') ||
				'cn.axi.psportal/.PortalLauncherActivity').trim();
		}
		if (mode === 'vulcan') {
			return String(uci.get('psportal', sid, 'launcher_component') ||
				'dev.vulcanlauncher/.MainActivity').trim();
		}
		return 'auto';
	},

	wakeAppCachedLabel: function(component) {
		var value = String(component || '');
		var pkg = value.split('/')[0];
		var entry = (this.wakeAppCachedLabels || {})[pkg];
		var label = entry && entry.label ? String(entry.label).trim() : '';
		if (!label || label.length > 80 ||
			/^res\/|^@|^0x[0-9a-fA-F]+$|\.(png|jpe?g|webp|xml|svg)$/i.test(label)) {
			return value;
		}
		return label + '  (' + pkg + ')';
	},

	getWakeAppSelect: function(rootEl, optRefs) {
		var widgetUi = optRefs && optRefs.wakeAppOpt ? optRefs.wakeAppOpt.getUIElement('global') : null;
		if (widgetUi && widgetUi.node) {
			var selectEl = widgetUi.node.querySelector('select');
			if (selectEl) return selectEl;
		}
		return rootEl ? rootEl.querySelector('#psportal-wake-app-select') : null;
	},

	refreshWakeApps: function(rootEl, onDone, optRefs) {
		var self = this;
		if (self.wakeAppsPending) return self.wakeAppsPending;
		var select = self.getWakeAppSelect(rootEl, optRefs);
		var hint = rootEl && rootEl.querySelector('#psportal-wake-app-hint');
		var btn = rootEl && rootEl.querySelector('#psportal-wake-app-refresh');
		if (!select) return Promise.resolve();
		var current = self.wakeAppUserChanged ? select.value : self.wakeAppCurrentValue('global');
		if (btn && !btn.getAttribute('data-orig-label')) {
			btn.setAttribute('data-orig-label', btn.textContent);
		}
		var setBusy = function(busy) {
			if (busy) {
				if (btn) {
					btn.disabled = true;
					btn.textContent = _('Refreshing installed APKs...');
				}
				select.disabled = true;
				if (hint) {
					hint.style.color = '#666';
					hint.textContent = _('Querying installed APKs from the Portal...');
				}
				if (typeof ui.showIndicator === 'function') ui.showIndicator();
			} else {
				if (btn) {
					btn.disabled = false;
					btn.textContent = btn.getAttribute('data-orig-label') || _('Refresh installed APKs');
				}
				select.disabled = false;
				if (typeof ui.hideIndicator === 'function') ui.hideIndicator();
			}
		};
		setBusy(true);
		self.wakeAppsPending = fs.exec('/usr/bin/psportal-wake-apps', ['--json']).then(function(res) {
			var data = {};
			try { data = JSON.parse(((res && res.stdout) || '').trim()); } catch (e) { data = {}; }
			var apps = (data && Array.isArray(data.apps)) ? data.apps : [];
			var usable = apps.filter(function(a) {
				return a && a.package && a.component &&
					/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.$]+$/.test(a.component);
			});
			var packages = {};
			usable.forEach(function(a) { packages[a.package] = a.component; });
			var ready = !!(data && data.ready === true);
			self.wakeAppsState = { ready: ready, packages: packages, apps: usable };

			select.innerHTML = '';
			select.appendChild(E('option', { 'value': 'off' }, _('Disabled (keep stock screen)')));
			select.appendChild(E('option', { 'value': 'auto' }, _('Auto (detect installed app)')));
			var matched = (current === 'off' || current === 'auto');
			usable.forEach(function(a) {
				var label = (a.label || a.package) + '  (' + a.package + ')';
				var opt = E('option', { 'value': a.component }, label);
				if (a.component === current) {
					opt.selected = true;
					matched = true;
				}
				select.appendChild(opt);
			});
			if (current && !matched) {
				var staleOpt = E('option', { 'value': current, 'selected': 'selected' },
					current + '  (' + _('current setting, not installed') + ')');
				if (ready) staleOpt.disabled = true;
				select.appendChild(staleOpt);
			}
			select.value = current;

			if (hint) {
				var base = usable.length
					? _('Found %s installed APK(s) on %s.').format(usable.length, data.ip || '')
					: ((data && data.error) || _('No installed APKs found; jailbreak the Portal first.'));
				if (!matched && ready) {
					base += ' ' + _('Current wake target is not installed; keep Auto or pick an installed APK.');
					hint.style.color = '#a94442';
				} else {
					hint.style.color = '#666';
				}
				hint.textContent = base;
			}
		}).catch(function(err) {
			self.wakeAppsState = { ready: false, packages: {}, apps: [] };
			if (hint) hint.textContent = _('Failed to query installed APKs: %s').format(err.message || err);
		}).then(function() {
			self.wakeAppsPending = null;
			setBusy(false);
			if (typeof onDone === 'function') setTimeout(onDone, 0);
			return self.wakeAppsState;
		});
		return self.wakeAppsPending;
	},

	updateNetworkTabHint: function(rootEl, isRedirect) {
		var hint = rootEl && rootEl.querySelector('#psportal-network-tab-hint');
		if (!hint) return;
		hint.textContent = isRedirect
			? _('Current mode: DNS redirection (90DNS). All rules below apply to the PS Portal only (dedicated DNS channel + MAC firewall rules): trigger domains resolve to spoof_ip, blocked / DoH domains to 127.0.0.1, and DoH IPs plus bypass protocols are dropped by MAC.')
			: _('Current mode: Block WAN. MAC-level firewall rules drop all WAN traffic for the PS Portal. The detailed rules below only take effect in DNS redirection mode.');
	},

	syncUiState: function(rootEl, opts, isFw4) {
		if (!rootEl) return;
		var enabled = opts.enableOpt ? opts.enableOpt.formvalue('global') : '0';
		var netMode = opts.netModeOpt ? (opts.netModeOpt.formvalue('global') || 'block_wan') : 'block_wan';
		var isRedirect = (netMode === 'dns_redirect');
		this.setRowInteractive(this.getOptionRow(rootEl, 'fw_mode'), isFw4);
		this.setRowInteractive(this.getOptionRow(rootEl, 'block_wan'), !isRedirect);
		var detailNames = [
			'trigger_domain', 'blocked_domain', 'block_ext_dns', 'block_dot',
			'block_ipv6', 'doh_domain', 'doh_ip', 'block_ip'
		];
		for (var i = 0; i < detailNames.length; i++) {
			this.setRowInteractive(this.getOptionRow(rootEl, detailNames[i]), isRedirect);
		}
		this.updateNetworkTabHint(rootEl, isRedirect);
		var modeWarn = rootEl.querySelector('#psportal-netmode-warning');
		if (modeWarn) modeWarn.style.display = isRedirect ? 'block' : 'none';
		var checkRow = this.getOptionRow(rootEl, '_check_btn');
		if (checkRow) {
			/* Self-test is a read-only check of the applied router state;
			 * form drafts must never disable it. */
			var btns = checkRow.querySelectorAll('button, input[type="button"]');
			for (var i = 0; i < btns.length; i++) {
				this.setButtonDisabledState(btns[i], false);
			}
		}
		var regionRow = this.getOptionRow(rootEl, '_region_actions');
		if (regionRow) {
			var savedRegion = uci.get('psportal', 'global', 'region_uc4') || '0';
			var regionEnabled = opts.regionUc4Opt ? opts.regionUc4Opt.formvalue('global') : savedRegion;
			var canPatch = (regionEnabled === '1') && (enabled === '1') && !this.hasUnsavedConfig(opts);
			var patchBtns = regionRow.querySelectorAll('[data-region-patch="1"]');
			for (var j = 0; j < patchBtns.length; j++) {
				this.setButtonDisabledState(patchBtns[j], !canPatch);
			}
		}
	},

	showResultModal: function(title, text, isError) {
		ui.hideModal();
		var pre = E('pre', {
			'style': 'background:#f5f5f5; padding:10px 12px; border:1px solid #e3e3e3; border-radius:4px; ' +
				'font-family:monospace; font-size:12px; line-height:1.5; max-height:360px; overflow-y:auto; ' +
				'white-space:pre-wrap; word-break:break-all; margin-bottom:10px;'
		}, text || '(no output)');

		var modal = ui.showModal(title, [
			E('div', {
				'style': 'color:' + (isError ? '#d9534f' : '#2e7d32') + '; font-weight:bold; margin-bottom:8px;'
			}, isError ? _('Execution failed - see details below') : _('Execution completed')),
			pre,
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn cbi-button-neutral', 'click': ui.hideModal }, _('Close'))
			])
		]);
		if (modal) {
			modal.style.maxWidth = '860px';
			modal.style.width = '92vw';
		}
	},

	handleCheck: function(opts, isFw4) {
		var hasDraft = this.hasUnsavedConfig(opts);
		ui.showModal(_('Running self-test...'), [
			E('p', { 'class': 'spinning' }, _('Calling psportal-check to verify the DNS channel, server ports, shared services and WAN block...'))
		]);
		return fs.exec('/usr/bin/psportal-check', []).then(function(res) {
			var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
			if (hasDraft) {
				out += '\n\n[NOTE] ' + _('Unsaved changes are present in the form; this self-test reflects the currently applied router state.');
			}
			ui.hideModal();
			this.showResultModal(_('Self-Test Results'), out, res && res.code !== 0);
		}.bind(this)).catch(function(err) {
			ui.hideModal();
			this.showResultModal(_('Self-Test Results'),
				_('Self-test execution failed: ') + (err.message || err), true);
		}.bind(this));
	},

	confirmRegionApply: function() {
		return new Promise(function(resolve, reject) {
			ui.showModal(_('Confirm UC4 region modification'), [
				E('p', { 'style': 'font-weight:bold; font-size:14px; line-height:1.6;' },
					_('This will modify the 3-byte region identifier in /mnt/vendor/persist/.sn.bin on your PS Portal (JPN -> UC4), enabling US 5 GHz channels 149-165 after a reboot.')),
				E('p', { 'style': 'line-height:1.6;' },
					_('A double-ended verified backup is created first, an already patched device is skipped, all other 125 bytes and the write result are verified, and failures are rolled back automatically. The 3-byte write runs through the bundled root hook on the next Portal jailbreak (no manual injection needed); restore JPN with --restore before any official firmware update.')),
				E('div', { 'class': 'right', 'style': 'margin-top:15px;' }, [
					E('button', { 'class': 'btn cbi-button-neutral', 'click': function() { ui.hideModal(); reject(new Error(_('Cancelled'))); } }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button-action important',
						'click': function() { ui.hideModal(); resolve(); }
					}, _('Confirm and Apply'))
				])
			]);
		});
	},

	handleRegionAction: function(mode, opts) {
		var self = this;
		if (mode === '--apply' || mode === '--dry-run') {
			if (this.hasUnsavedConfig(opts)) {
				ui.addNotification(null, E('p', _('Unsaved changes detected. Please click Save & Apply first.')), 'warning');
				return;
			}
		}
		var run = function() {
			ui.showModal(_('Running region helper...'), [
				E('p', { 'class': 'spinning' }, _('Calling psportal-region %s...').format(mode))
			]);
			return fs.exec('/usr/bin/psportal-region', [mode]).then(function(res) {
				var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
				ui.hideModal();
				if ((mode === '--apply' || mode === '--restore') && out.indexOf('STAGED:') >= 0) {
					self.showStagedTaskModal(mode, out);
					return;
				}
				self.showResultModal(_('PS Portal Region'), out, res && res.code !== 0);
			}).catch(function(err) {
				ui.hideModal();
				ui.addNotification(null, E('p', _('Region helper execution failed: ') + (err.message || err)), 'error');
			});
		};
		if (mode === '--apply') {
			return this.confirmRegionApply().then(run).catch(function(err) {
				if (err && err.message !== _('Cancelled')) {
					ui.addNotification(null, E('p', err.message || String(err)), 'error');
				}
			});
		}
		return run();
	},

	confirmCertRenew: function() {
		return new Promise(function(resolve, reject) {
			ui.showModal(_('Confirm manual TLS certificate renewal'), [
				E('p', { 'style': 'font-weight:bold; font-size:14px; line-height:1.6;' },
					_('This will mint a new 365-day eMudhra-signed TLS leaf on the router, replacing server.pem and leaf_key.pem, refreshing manifest.sha256 and briefly restarting the jailbreak service.')),
				E('p', { 'style': 'line-height:1.6;' },
					_('The previous pair is backed up under /etc/psportal/cert-backup and restored automatically if any verification fails. Requires the signing chain to be installed first.')),
				E('div', { 'class': 'right', 'style': 'margin-top:15px;' }, [
					E('button', { 'class': 'btn cbi-button-neutral', 'click': function() { ui.hideModal(); reject(new Error(_('Cancelled'))); } }, _('Cancel')),
					E('button', {
						'class': 'btn cbi-button-action important',
						'click': function() { ui.hideModal(); resolve(); }
					}, _('Confirm and Renew'))
				])
			]);
		});
	},

	handleCertAction: function(argsStr, opts) {
		var self = this;
		if (opts && this.hasUnsavedConfig(opts)) {
			ui.addNotification(null, E('p', _('Unsaved changes detected. Please click Save & Apply first.')), 'warning');
			return;
		}
		var args = argsStr.split(' ');
		var run = function() {
			ui.showModal(_('Running certificate helper...'), [
				E('p', { 'class': 'spinning' }, _('Calling psportal-cert %s...').format(argsStr))
			]);
			return fs.exec('/usr/bin/psportal-cert', args).then(function(res) {
				var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
				ui.hideModal();
				self.showResultModal(_('TLS Certificate'), out, res && res.code !== 0);
			}).catch(function(err) {
				ui.hideModal();
				ui.addNotification(null, E('p', _('Certificate helper execution failed: ') + (err.message || err)), 'error');
			});
		};
		if (argsStr.indexOf('--renew') >= 0) {
			return this.confirmCertRenew().then(run).catch(function(err) {
				if (err && err.message !== _('Cancelled')) {
					ui.addNotification(null, E('p', err.message || String(err)), 'error');
				}
			});
		}
		return run();
	},

	showStagedTaskModal: function(mode, out) {
		var self = this;
		var title = (mode === '--apply')
			? _('Root task staged: UC4 patch')
			: _('Root task staged: JPN restore');
		ui.showModal(title, [
			E('p', { 'style': 'line-height:1.6;' },
				_('Tap "Jailbreak" on the PS Portal once (or reboot it). The bundled root hook will execute the fixed 3-byte task automatically; this page will then verify the result and restore the ready gate.')),
			E('pre', { 'style': 'max-height:220px; overflow:auto; font-size:11px; white-space:pre-wrap;' }, out),
			E('div', { 'class': 'right', 'style': 'margin-top:15px;' }, [
				E('button', { 'class': 'btn cbi-button-negative', 'click': function() {
					ui.hideModal();
					fs.exec('/usr/bin/psportal-region', ['--cancel']).then(function(r) {
						var text = ((r && r.stdout || '') + (r && r.stderr || '')).trim();
						self.showResultModal(_('PS Portal Region'), text, false);
					});
				} }, _('Cancel Staged Task')),
				E('button', {
					'class': 'btn cbi-button-action important',
					'click': function() { ui.hideModal(); self.pollRegionFinish(mode); }
				}, _('Wait for Completion'))
			])
		]);
	},

	pollRegionFinish: function(mode) {
		var self = this;
		var tries = 0;
		ui.addNotification(null, E('p', _('Waiting for the PS Portal jailbreak to complete the staged task...')), 'notice');
		var tick = function() {
			tries++;
			return fs.exec('/usr/bin/psportal-region', ['--finish']).then(function(res) {
				var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
				if (out.indexOf('PENDING:') >= 0) {
					if (tries >= 60) {
						self.showResultModal(_('PS Portal Region'),
							out + '\n\n' + _('Timed out waiting for the jailbreak. Tap "Jailbreak" on the Portal or run psportal-region --finish later.'), true);
						return;
					}
					return new Promise(function(r) { setTimeout(r, 3000); }).then(tick);
				}
				self.showResultModal(_('PS Portal Region'), out, res && res.code !== 0);
			}).catch(function(err) {
				ui.addNotification(null, E('p', _('Region finish check failed: ') + (err.message || err)), 'error');
			});
		};
		return tick();
	},

	showErrorModal: function(message) {
		ui.showModal(_('Configuration Error'), [
			E('p', { 'style': 'font-weight:bold; font-size:14px; line-height:1.6;' }, message),
			E('div', { 'class': 'right', 'style': 'margin-top: 15px;' }, [
				E('button', { 'class': 'btn cbi-button-negative important', 'click': ui.hideModal }, _('Close'))
			])
		]);
		return Promise.reject(new Error(message));
	},

	verifyAutoInstallSources: function(wantLauncher, wantConsole) {
		var apps = [];
		if (wantLauncher === '1') apps.push({ app: 'vulcan', label: _('Vulcan Launcher') });
		if (wantConsole === '1') apps.push({ app: 'console', label: _('PS Portal Console') });
		var chain = Promise.resolve();
		apps.forEach(function(item) {
			chain = chain.then(function() {
				return fs.exec('/usr/bin/psportal-apk-update', ['--app', item.app, '--verify-source'])
					.then(function(res) {
						var data = {};
						try { data = JSON.parse((res && res.stdout || '').trim() || '{}'); }
						catch (e) {}
						if ((res && res.code !== 0) || !data.ok) {
							throw new Error(_('Auto-install of %s requires a valid upstream source (%s). Check failed: %s').format(
								item.label, data.repo || '-', data.error || _('upstream source unavailable')));
						}
					});
			});
		});
		return chain;
	},

	assetsManageHtml: function(assetStats, updateData) {
		var self = this;
		updateData = updateData || {};
		/* Uniform control height keeps online/update, file picker and upload
		 * buttons aligned along the same top and bottom edges in every row. */
		var btnStyle = 'height:26px; box-sizing:border-box; line-height:24px; padding:0 9px; ' +
			'font-size:12px; border-radius:4px; white-space:nowrap; margin:0; vertical-align:middle;';
		var fileStyle = 'height:26px; box-sizing:border-box; line-height:24px; padding:1px 6px; ' +
			'font-size:12px; border-radius:4px; max-width:170px; margin:0; vertical-align:middle;';
		var labels = {
			'adbkey': _('ADB private key (adbkey)'),
			'adbkey.pub': _('ADB public key (adbkey.pub)'),
			'leaf_key.pem': _('TLS leaf private key (leaf_key.pem)'),
			'server.pem': _('TLS certificate chain (server.pem)'),
			'vulcan-launcher.apk': _('Vulcan Launcher (vulcan-launcher)'),
			'psportal-console.apk': _('Portal Console (psportal-console)')
		};
		var rowsHtml = function(group) {
			var out = '';
			for (var i = 0; i < ASSET_FILES.length; i++) {
				var entry = ASSET_FILES[i];
				if (entry.group !== group) continue;
				var st = assetStats[i];
				var online = '';
				if (entry.app) {
					var info = self.apkUpdateInfoHtml(entry.app, updateData[entry.app], !!(st && st.size != null));
					online = '<span data-asset-upstream="' + entry.app + '" style="flex:1 1 160px; font-size:12px;">' + info.badge + '</span>' +
						'<button type="button" class="btn cbi-button-action" data-asset-online="' + entry.app + '"' +
						(info.disabled ? ' disabled="disabled"' : '') +
						' style="' + btnStyle + '">' + info.label + '</button>';
				}
				out += '<div style="display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:6px 0; border-bottom:1px solid #eef2f7;">' +
					'<span style="flex:0 0 205px; font-weight:500;">' + self.escHtml(labels[entry.name]) + '</span>' +
					'<span data-asset-status="' + entry.name + '" style="flex:0 0 145px; font-size:12px;">' +
					self.assetRowStatusHtml(entry, st) + '</span>' +
					(online || '<span style="flex:1 1 auto;"></span>') +
					'<input type="file" data-asset="' + entry.name + '"' +
					(entry.app ? ' accept=".apk,application/vnd.android.package-archive"' : '') +
					' style="' + fileStyle + '" />' +
					'<button type="button" class="btn cbi-button-neutral" data-asset-upload="' + entry.name +
					'" style="' + btnStyle + '">' + _('Upload') + '</button>' +
					'</div>';
			}
			return out;
		};
		return '<div id="psportal-assets-manage" style="padding:8px 12px; background:#fcfdff; border:1px solid #e2e8f0; border-radius:4px; line-height:1.6;">' +
			'<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">' +
			'<span id="psportal-assets-summary">' + self.assetSummaryHtml(assetStats.map(function(r, i) {
				return { entry: ASSET_FILES[i], st: assetStats[i] };
			})) + '</span>' +
			'<button type="button" class="btn cbi-button-neutral" id="psportal-assets-refresh-btn" style="' + btnStyle + '">' +
			_('Refresh Assets & Upstream') + '</button>' +
			'</div>' +
			'<div style="font-weight:bold; color:#2b6cb0; margin:8px 0 2px;">' + _('Key Assets') + '</div>' +
			rowsHtml('keys') +
			'<div style="font-weight:bold; color:#2b6cb0; margin:12px 0 2px;">' + _('APK Assets') + '</div>' +
			rowsHtml('apks') +
			'<p style="margin:10px 0 0; font-size:12px; color:#555;">' +
				_('Keys are validated as pairs (adbkey + adbkey.pub, server.pem + leaf_key.pem); upload the counterpart first or together.') + '<br/>' +
				_('APK online install/update verifies the GitHub release SHA-256 digest and APK identifiers, backs up the old copy and replaces the router APK. If no APK is uploaded yet, it can be installed online directly. Portal must be jailbroken and ready for device installation; never automatic.') +
			'</p>' +
			'</div>';
	},

	keySummaryHtml: function(assetStats) {
		var results = [];
		for (var i = 0; i < ASSET_FILES.length; i++) {
			if (ASSET_FILES[i].group === 'keys') {
				results.push({ entry: ASSET_FILES[i], st: assetStats[i] });
			}
		}
		return this.assetSummaryHtml(results);
	},

	assetSummaryHtml: function(results) {
		/* APK packages are optional post-jailbreak installs, not required
		 * jailbreak assets; only the 4 key assets count toward readiness. */
		var required = 0, installed = 0, missing = [];
		for (var i = 0; i < results.length; i++) {
			var r = results[i];
			if (!r.entry || r.entry.group !== 'keys' || r.entry.optional) continue;
			required++;
			if (r.st && r.st.size != null) {
				installed++;
			} else {
				missing.push(r.entry.name);
			}
		}
		var html = _('Installed keys %d/%d').format(installed, required);
		if (missing.length) {
			return html + ' — <span style="color:#d9534f; font-weight:bold;">' +
				_('missing: %s').format(missing.join(', ')) + '</span>';
		}
		return '<span style="color:#2e7d32; font-weight:bold;">' + html + '</span>';
	},

	escHtml: function(s) {
		return String(s == null ? '' : s)
			.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	},

	assetRowStatusHtml: function(entry, st) {
		if (st && st.size != null) {
			return '<span style="color:#2e7d32; font-weight:bold;">' +
				_('Installed (%s bytes)').format(String(st.size)) + '</span>';
		}
		return entry.optional
			? '<span style="color:#667085;">' + _('Not installed (optional)') + '</span>'
			: '<span style="color:#d9534f; font-weight:bold;">' + _('Missing') + '</span>';
	},

	apkUpdateInfoHtml: function(app, st, localPresent) {
		st = st || {};
		var esc = this.escHtml;
		var ver = st.remote_version ? esc(st.remote_version) : '-';
		var link = (typeof st.release_url === 'string' && /^https:\/\/github\.com\//.test(st.release_url))
			? ' <a href="' + esc(st.release_url) + '" target="_blank" rel="noopener noreferrer">' + _('Release notes') + '</a>'
			: '';
		var badge, label, disabled;
		if (st.error) {
			badge = '<span style="color:#c05621;">' + _('Check failed') + '</span>' + link;
			label = _('Online Install / Update');
			disabled = false;
		} else if (st.update_available) {
			badge = '<span style="color:#b7791f; font-weight:bold;">' +
				(localPresent ? _('Upstream %s available').format(ver) : _('Upstream %s; install directly').format(ver)) +
				'</span>' + link;
			label = localPresent ? _('Online Update') : _('Online Install');
			disabled = false;
		} else if (st.device_pending) {
			badge = '<span style="color:#b7791f; font-weight:bold;">' + _('Router updated; device install pending') + '</span>' + link;
			label = _('Install on Portal');
			disabled = false;
		} else if (st.remote_version) {
			badge = '<span style="color:#2e7d32;">' + _('Up to date (%s)').format(ver) + '</span>' + link;
			label = _('Update');
			disabled = true;
		} else {
			badge = '<span style="color:#667085;">' + _('Not checked yet') + '</span>';
			label = _('Online Install / Update');
			disabled = false;
		}
		return { badge: badge, label: label, disabled: disabled };
	},

	refreshAssetStatus: function(box, updates) {
		if (!box) return Promise.resolve();
		var self = this;
		var stats = Promise.all(ASSET_FILES.map(function(entry) {
			return L.resolveDefault(fs.stat('/usr/share/psportal/' + entry.name), null).then(function(st) {
				return { entry: entry, st: st };
			});
		}));
		var upd = updates
			? Promise.resolve(updates)
			: fs.exec('/usr/bin/psportal-apk-update', ['--app', 'all', '--status']).then(function(res) {
				try { return JSON.parse((res && res.stdout || '').trim() || '{}') || {}; }
				catch (e) { return {}; }
			}).catch(function() { return {}; });
		return Promise.all([stats, upd]).then(function(all) {
			var results = all[0], updateData = all[1] || {};
			for (var i = 0; i < results.length; i++) {
				var r = results[i];
				var el = box.querySelector('[data-asset-status="' + r.entry.name + '"]');
				if (el) el.innerHTML = self.assetRowStatusHtml(r.entry, r.st);
				if (r.entry.app) {
					var info = self.apkUpdateInfoHtml(r.entry.app, updateData[r.entry.app], !!(r.st && r.st.size != null));
					var badge = box.querySelector('[data-asset-upstream="' + r.entry.app + '"]');
					if (badge) badge.innerHTML = info.badge;
					var btn = box.querySelector('[data-asset-online="' + r.entry.app + '"]');
					if (btn) {
						btn.textContent = info.label;
						btn.disabled = info.disabled;
					}
				}
			}
			var sum = box.querySelector('#psportal-assets-summary');
			if (sum) sum.innerHTML = self.assetSummaryHtml(results);
			var envSum = box.querySelector('#psportal-env-assets-summary');
			if (envSum) envSum.innerHTML = self.keySummaryHtml(results.map(function(r) { return r.st; }));
			return { results: results, updates: updateData };
		});
	},

	refreshPortalStatus: function(box) {
		if (!box) return Promise.resolve();
		var el = box.querySelector('#psportal-jailbreak-status');
		if (!el) return Promise.resolve();
		var self = this;
		return fs.exec('/usr/bin/psportal-status', ['--json']).then(function(res) {
			var raw = (res && res.stdout || '').trim();
			var st = null;
			try { st = JSON.parse(raw); } catch (e) {}
			var color, html;
			if (!st || !st.ip) {
				color = '#667085';
				html = _('PS Portal not connected');
			} else if (st.ready) {
				color = '#2e7d32';
				html = '<b>' + _('Jailbroken (ready in current boot cycle)') + '</b> — ' + st.ip +
					'<br/>' + _('ADB: %s | Launcher: %s | Console: %s | HOME: %s | Hotkey: %s').format(
						st.adb_ready ? _('Ready') : _('Not ready'),
						st.launcher ? _('Installed') : _('Not installed'),
						st.console ? _('Installed') : _('Not installed'),
						st.home_role ? _('Active') : _('Inactive'),
						st.accessibility ? _('Active') : _('Inactive'));
			} else if (st.root_ok) {
				color = '#b45309';
				html = '<b>' + _('Jailbreak expired after Portal reboot') + '</b> — ' + st.ip +
					'<br/>' + _('ADB 5555 is gone; open the system update page once to run the jailbreak again.');
			} else {
				color = '#667085';
				html = _('Portal connected, not jailbroken') + ' — ' + st.ip;
			}
			el.innerHTML = '<span style="color:' + color + '; font-weight:bold;">' + html + '</span> ' +
				'<button type="button" id="psportal-status-refresh" class="cbi-button cbi-button-apply" style="margin-left:8px; padding:2px 8px; font-size:12px;">' +
				_('Refresh') + '</button>';
			var btn = el.querySelector('#psportal-status-refresh');
			if (btn) btn.addEventListener('click', function(ev) {
				ev.preventDefault();
				return self.refreshPortalStatus(box);
			});
			return st;
		}).catch(function() {
			el.textContent = _('Status unavailable');
		});
	},

	uploadOneFile: function(entry, progressEl) {
		var file = entry.file;
		var offset = 0;

		function nextChunk() {
			if (offset >= file.size) return Promise.resolve();
			var end = Math.min(offset + ASSET_CHUNK_SIZE, file.size);
			return file.slice(offset, end).arrayBuffer().then(function(buf) {
				var bytes = new Uint8Array(buf);
				var bin = '';
				for (var i = 0; i < bytes.length; i++) {
					bin += String.fromCharCode(bytes[i]);
				}
				var args = ['--put', entry.name, btoa(bin)];
				if (offset === 0) args.push('--first');
				return fs.exec('/usr/bin/psportal-assets', args).then(function(res) {
					if (!res || res.code !== 0) {
						throw new Error(entry.name + ': ' + ((res && (res.stderr || res.stdout)) || _('Upload failed')));
					}
					offset = end;
					if (progressEl) {
						progressEl.textContent = _('Uploading %s: %d / %d bytes').format(
							entry.name, offset, file.size);
					}
					return nextChunk();
				});
			});
		}
		return nextChunk();
	},

	handleAssetRowUpload: function(node, name) {
		var self = this;
		if (!node) return;
		var input = node.querySelector('input[type="file"][data-asset="' + name + '"]');
		var file = input && input.files && input.files[0];
		if (!file) {
			ui.addNotification(null, E('p', _('Select a file for %s first.').format(name)), 'warning');
			return;
		}
		var progressPre = E('pre', {
			'style': 'background:#f5f5f5; padding:10px 12px; border:1px solid #e3e3e3; ' +
				'border-radius:4px; font-family:monospace; font-size:12px; line-height:1.5; ' +
				'max-height:220px; overflow-y:auto; white-space:pre-wrap; margin:0;'
		}, _('Uploading %s to the router...').format(name));
		ui.showModal(_('Uploading asset...'), [progressPre]);

		return fs.exec('/usr/bin/psportal-assets', ['--reset'])
			.then(function() { return self.uploadOneFile({ name: name, file: file }, progressPre); })
			.then(function() { return fs.exec('/usr/bin/psportal-assets', ['--dir', '/tmp/psportal-assets-upload']); })
			.then(function(res) {
				ui.hideModal();
				var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
				self.showResultModal(_('Runtime Assets'), out, res && res.code !== 0);
				input.value = '';
				return self.refreshAssetStatus(node);
			}).catch(function(err) {
				ui.hideModal();
				ui.addNotification(null, E('p', _('Asset upload failed: ') + (err.message || err)), 'error');
			});
	},

	loadApkStatus: function() {
		return fs.exec('/usr/bin/psportal-apk-update', ['--app', 'all', '--status']).then(function(res) {
			try { return JSON.parse((res && res.stdout || '').trim() || '{}') || {}; }
			catch (e) { return {}; }
		}).catch(function() { return {}; });
	},

	handleApkOnlineUpdate: function(node, app) {
		var self = this;
		if (!node) return;
		var btn = node.querySelector('[data-asset-online="' + app + '"]');
		var busy = _('Checking upstream and installing...');
		if (btn) { btn.disabled = true; btn.textContent = busy; }

		return fs.exec('/usr/bin/psportal-apk-update', ['--app', app, '--check'])
			.then(function(res) {
				var st = {};
				try { st = JSON.parse((res && res.stdout || '').trim() || '{}'); } catch (e) {}
				if (st.error) throw new Error(st.error);
				if (!st.update_available && !st.device_pending) {
					ui.addNotification(null, E('p', _('Already up to date with upstream (%s).').format(st.remote_version || '?')), 'info');
					return self.refreshAssetStatus(node);
				}
				if (btn) btn.textContent = _('Downloading and installing update...');
				return fs.exec('/usr/bin/psportal-apk-update', ['--app', app, '--apply']).then(function(ares) {
					var data = {};
					try { data = JSON.parse((ares && ares.stdout || '').trim() || '{}'); } catch (e) {}
					if (ares && ares.code !== 0 || data.ok === false) {
						throw new Error(data.error || (ares && ares.stderr) || _('Update command failed'));
					}
					var msg;
					if (data.changed) {
						msg = _('APK updated to %s. %s').format(data.version || '?', data.warning || data.device_install || '');
					} else if (data.device_install && data.device_install.indexOf('installed on') === 0) {
						msg = _('APK installed on Portal (%s).').format(data.device_install);
					} else {
						msg = _('Already up to date with upstream (%s).').format(data.version || '?');
					}
					ui.addNotification(null, E('p', msg), 'info');
					return self.loadApkStatus().then(function(updates) {
						return self.refreshAssetStatus(node, updates);
					});
				});
			}).catch(function(err) {
				ui.addNotification(null, E('p', _('Online update failed: ') + (err.message || err)), 'error');
				return self.loadApkStatus().then(function(updates) {
					return self.refreshAssetStatus(node, updates);
				});
			});
	},

	refreshAssetsAndUpdates: function(node) {
		var self = this;
		if (!node) return;
		var btn = node.querySelector('#psportal-assets-refresh-btn');
		if (btn) { btn.disabled = true; btn.textContent = _('Refreshing...'); }
		return fs.exec('/usr/bin/psportal-apk-update', ['--app', 'all', '--check'])
			.catch(function() { return null; })
			.then(function() { return self.loadApkStatus(); })
			.then(function(updates) { return self.refreshAssetStatus(node, updates); })
			.then(function(res) {
				var b = node.querySelector('#psportal-assets-refresh-btn');
				if (b) { b.disabled = false; b.textContent = _('Refresh Assets & Upstream'); }
				return res;
			}, function(err) {
				var b = node.querySelector('#psportal-assets-refresh-btn');
				if (b) { b.disabled = false; b.textContent = _('Refresh Assets & Upstream'); }
				throw err;
			});
	},

	handleApkDeliver: function(node) {
		var self = this;
		var input = node.querySelector('#psportal-apk-deliver-file');
		var status = node.querySelector('#psportal-apk-deliver-status');
		var file = input && input.files && input.files[0];
		if (!file) {
			ui.addNotification(null, E('p', _('Select an APK file first.')), 'warning');
			return;
		}
		if (!/\.apk$/i.test(file.name)) {
			ui.addNotification(null, E('p', _('Please choose a .apk file.')), 'warning');
			return;
		}
		if (status) status.textContent = _('Preparing delivery...');

		return new Promise(function(resolve, reject) {
			var xhr = new XMLHttpRequest();
			/* Same-origin uhttpd CGI: works on both HTTP and HTTPS LuCI, no CORS
			 * preflight, no mixed-content blocking, no proxy detours. */
			xhr.open('POST', '/cgi-bin/psportal-deliver', true);
			xhr.setRequestHeader('Content-Type', 'application/vnd.android.package-archive');
			xhr.upload.onprogress = function(e) {
				if (e.lengthComputable && status) {
					status.textContent = _('Delivering %s: %d / %d bytes').format(
						file.name, e.loaded, e.total);
				}
			};
			xhr.onload = function() {
				var data;
				try { data = JSON.parse(xhr.responseText); }
				catch (e) { data = { ok: false, error: xhr.responseText || ('HTTP ' + xhr.status) }; }
				resolve({ ok: xhr.status === 200 && !!data.ok, data: data });
			};
			xhr.onerror = function() {
				reject(new Error(_('Cannot reach the plugin delivery endpoint')));
			};
			xhr.send(file);
		}).then(function(r) {
			var d = r.data || {};
			var msg = [
				_('File: %s (%d bytes)').format(file.name, file.size),
				_('Elapsed: %s s').format(String(d.elapsed || '?')),
				d.install_output || d.error || ''
			].filter(Boolean).join('\n');
			if (status) {
				status.textContent = r.ok ? _('Installation succeeded.') : _('Installation failed.');
			}
			self.showResultModal(_('Deliver APK to Portal'), msg, !r.ok);
		}).catch(function(err) {
			if (status) status.textContent = '';
			ui.addNotification(null, E('p', _('APK delivery failed: ') + (err.message || err)), 'error');
		});
	},

	render: function(data) {
		var self = this;
		self.wakeAppCachedLabels = data[6] || {};
		var isFw4 = data[4];
		var netDefaults = this.detectNetworkDefaults();
		var sw2Ip = uci.get('switch2-block', 'global', 'spoof_ip') || '';
		var sw2Enabled = uci.get('switch2-block', 'global', 'enabled') || '0';
		var m, s, o, renderedNode = null, optRefs = null;

		var refreshState = function() {
			if (renderedNode) self.syncUiState(renderedNode, optRefs, isFw4);
		};

		m = new form.Map('psportal', _('PS Portal Jailbreak'),
			_('Provides an isolated DNS / HTTPS channel for PlayStation Portal to trigger the temporary-root flow, while keeping main LAN DNS, DHCP and LuCI working normally.'));

		s = m.section(form.NamedSection, 'global', 'global', _('Settings'));
		s.anonymous = true;
		s.tab('general', _('General Settings'));
		s.tab('network', _('Detailed Blocking Rules'));
		s.tab('region', _('Region Code (Optional)'));
		s.tab('cert', _('TLS Certificate Renewal'));
		s.tab('assets', _('Runtime Assets'));
		s.selected_tab = 'general';

		o = s.taboption('general', form.DummyValue, '_status', _('Environment Status'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			var fwHtml = isFw4
				? '<span style="color:#5cb85c; font-weight:bold;">fw4 (nftables)</span>'
				: '<span style="color:#f0ad4e; font-weight:bold;">fw3 (iptables) - /etc/firewall.user</span>';
			var sw2Html = sw2Enabled === '1'
				? '<span style="color:#5cb85c; font-weight:bold;">' + _('enabled') + '</span> (spoof_ip=' + (sw2Ip || '-') + ')'
				: '<span style="color:#888888;">' + _('disabled') + '</span>';
			return '<div style="padding:8px 12px; background:#f8fafc; border-left:4px solid #2b6cb0; border-radius:4px; line-height:1.6;">' +
				_('Firewall:') + ' ' + fwHtml + '<br/>' +
				_('Switch 2 Blocker coexistence:') + ' ' + sw2Html + '<br/>' +
				_('PS Portal status:') + ' <span id="psportal-jailbreak-status">' + _('Reading...') + '</span><br/>' +
				_('Key runtime assets:') + ' <span id="psportal-env-assets-summary">' + self.keySummaryHtml(assetStats) + '</span>' +
				'</div>';
		};

		o = s.taboption('general', form.Flag, 'enabled', _('Enable Plugin'),
			_('Apply the dedicated DNS channel and the selected network isolation mode after saving. Disabling restores the original router configuration.'));
		o.rmempty = false;
		o.onchange = function() { setTimeout(refreshState, 0); };
		var enableOpt = o;

		o = s.taboption('general', form.Value, 'portal_mac', _('PS Portal MAC Address'),
			_('Required. Use the Wi-Fi MAC when connected through an external Wi-Fi AP, or the base Ethernet MAC when docked.'));
		o.datatype = 'macaddr';
		o.placeholder = 'AA:BB:CC:DD:EE:FF';
		o.rmempty = false;
		o.validate = function(section_id, value) {
			var clean = String(value || '').trim().toUpperCase();
			if (clean === '11:22:33:44:55:66') {
				return _('Replace the example MAC with the real PS Portal MAC address.');
			}
			return true;
		};
		var macOpt = o;

		o = s.taboption('general', form.Value, 'lan_ip', _('Router Main LAN IP'),
			_('Used to narrow main dnsmasq and LuCI by listen IP. Auto-detected from the LAN interface.'));
		o.datatype = 'ip4addr';
		if (netDefaults.lanIp) {
			o.default = netDefaults.lanIp;
			o.placeholder = netDefaults.lanIp;
		}
		o.rmempty = false;
		var lanOpt = o;

		o = s.taboption('general', form.Value, 'spoof_ip', _('Dedicated DNS Channel IP'),
			_('Same-subnet alias IP on br-lan serving DNS (53), SNTP (123), HTTP (80) and HTTPS (443) only to the PS Portal.'));
		o.datatype = 'ip4addr';
		if (netDefaults.spoofIp) {
			o.default = netDefaults.spoofIp;
			o.placeholder = netDefaults.spoofIp;
		}
		o.rmempty = false;
		o.validate = function(section_id, value) {
			var lanVal = lanOpt.formvalue(section_id);
			var clean = String(value || '').trim();
			if (sw2Ip && clean === sw2Ip) {
				return _('Conflicts with Switch 2 Blocker spoof_ip (%s). Choose another IP.').format(sw2Ip);
			}
			if (lanVal && clean === lanVal) {
				return _('Dedicated DNS Channel IP cannot be identical to Router Main LAN IP.');
			}
			if (lanVal && clean && lanVal.split('.').slice(0, 3).join('.') !== clean.split('.').slice(0, 3).join('.')) {
				return _('Must be in the same /24 subnet as Main LAN IP (%s.x).').format(lanVal.split('.').slice(0, 3).join('.'));
			}
			return true;
		};
		var spoofOpt = o;

		o = s.taboption('general', form.Value, 'portal_ip', _('PS Portal Static IP (Optional)'),
			_('Leave blank for dynamic DHCP assignment. If set, must be in the same subnet and not equal to the LAN or dedicated DNS IP.'));
		o.datatype = 'ip4addr';
		o.placeholder = netDefaults.prefix ? _('Auto-assign (e.g. %s.x)').format(netDefaults.prefix) : _('Auto-assign');
		o.rmempty = true;
		o.validate = function(section_id, value) {
			var clean = String(value || '').trim();
			if (!clean) return true;
			var lanVal = lanOpt.formvalue(section_id);
			var spoofVal = spoofOpt.formvalue(section_id);
			if (clean === lanVal || clean === spoofVal) {
				return _('Static IP cannot be identical to Main LAN IP or Dedicated DNS Channel IP.');
			}
			if (lanVal && lanVal.split('.').slice(0, 3).join('.') !== clean.split('.').slice(0, 3).join('.')) {
				return _('Static IP must be in the same subnet as Main LAN IP (%s.x).').format(lanVal.split('.').slice(0, 3).join('.'));
			}
			return true;
		};
		var portalOpt = o;

		o = s.taboption('general', form.ListValue, 'net_mode', _('Network Isolation Mode'),
			_('Choose how to keep the Portal from receiving official firmware updates while allowing third-party streaming tools to reach the internet.'));
		o.value('block_wan', _('Block WAN (most secure)'));
		o.value('dns_redirect', _('DNS redirection (90DNS rules)'));
		o.default = 'block_wan';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'net_mode');
			return (v === null || v === undefined || v === '') ? 'block_wan' : v;
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var netModeOpt = o;

		o = s.taboption('general', form.DummyValue, '_netmode_warning', _('DNS Redirection Risk'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div id="psportal-netmode-warning" style="display:none; padding:8px 12px; background:#fff8e6; border-left:4px solid #d97706; border-radius:4px; line-height:1.6;">' +
				_('In DNS redirection mode PlayStation / Sony domains are redirected locally (trigger hosts to the dedicated channel IP, all other Sony hosts to 127.0.0.1); IPv6, external DNS / DoT (53/853) and IP-literal public DoH endpoints (443) remain blocked by MAC. Non-PlayStation domains can reach the WAN so third-party streaming tools work, but a missed Sony update/CDN domain could allow an official firmware upgrade. Use Block WAN if you need maximum protection.') +
				'</div>';
		};

		o = s.taboption('general', form.Flag, 'block_wan', _('Block PS Portal from WAN via Firewall'),
			_('Only effective in Block WAN mode: MAC-based fw3/fw4 rules block all WAN forwarding and IPv6 ICMPv6 for the PS Portal, preventing DoH / DoT / QUIC bypass. LAN-side communication is preserved.'));
		o.default = '1';
		o.rmempty = false;
		var blockWanOpt = o;

		var fwModeOpt = null;
		if (isFw4) {
			o = s.taboption('general', form.ListValue, 'fw_mode', _('fw4 Firewall Rule Mode'),
				_('Where to write the MAC-based WAN block rules under fw4. fw3 always uses /etc/firewall.user.'));
			o.value('nftables_d', _('/etc/nftables.d/ native directory (Official OpenWrt)'));
			o.value('firewall_user', _('/etc/firewall.user custom script'));
			o.default = 'nftables_d';
			o.rmempty = false;
			fwModeOpt = o;
		}

		/* Complete DNS / firewall rule management on the dedicated tab. */
		o = s.taboption('network', form.DummyValue, '_network_tab_hint', _('Active Rule Scope'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div id="psportal-network-tab-hint" style="padding:8px 12px; background:#f8fafc; border-left:4px solid #2b6cb0; border-radius:4px; line-height:1.6;"></div>';
		};

		o = s.taboption('network', form.DynamicList, 'trigger_domain', _('Trigger Domains -> spoof_ip'),
			_('Domains resolved to the dedicated DNS channel IP (spoof_ip) so the Portal reaches the exploit / update-check page. Defaults: dwc.dl.playstation.net, www.playstation.com, telemetry-web.api.playstation.com, ca.account.sony.com. Built-in connectivity probes are always included; an empty list falls back to the four defaults.'));
		o.placeholder = 'dwc.dl.playstation.net';
		var triggerDomainOpt = o;

		o = s.taboption('network', form.DynamicList, 'blocked_domain', _('Blocked PlayStation / Sony Domains -> 127.0.0.1'),
			_('PlayStation / Sony / CDN domain suffixes resolved to 127.0.0.1 in DNS redirection mode. Defaults include auth.api.sonyentertainmentnetwork.com, gs2.ww.prod.dl.playstation.net.edgesuite.net and the built-in Sony / PlayStation suffixes; an empty list falls back to the built-in suffixes.'));
		o.placeholder = 'auth.api.sonyentertainmentnetwork.com';
		var blockedDomainOpt = o;

		o = s.taboption('network', form.Flag, 'block_ext_dns', _('Block External DNS (port 53)'),
			_('Drop UDP/TCP port 53 traffic to any DNS server other than the dedicated channel IP for the PS Portal MAC (dns_redirect mode only).'));
		o.default = '1';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'block_ext_dns');
			return (v === null || v === undefined || v === '') ? '1' : v;
		};
		var blockExtDnsOpt = o;

		o = s.taboption('network', form.Flag, 'block_dot', _('Block DNS-over-TLS (port 853)'),
			_('Drop TCP port 853 traffic for the PS Portal MAC to prevent DoT bypass (dns_redirect mode only).'));
		o.default = '1';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'block_dot');
			return (v === null || v === undefined || v === '') ? '1' : v;
		};
		var blockDotOpt = o;

		o = s.taboption('network', form.Flag, 'block_ipv6', _('Block IPv6'),
			_('Drop IPv6 ICMPv6 / forwarding for the PS Portal MAC to prevent IPv6 DNS bypass (dns_redirect mode only).'));
		o.default = '1';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'block_ipv6');
			return (v === null || v === undefined || v === '') ? '1' : v;
		};
		var blockIpv6Opt = o;

		o = s.taboption('network', form.DynamicList, 'doh_domain', _('DoH Domain Blacklist -> 127.0.0.1'),
			_('Public DoH domain suffixes resolved to 127.0.0.1 in DNS redirection mode. The default list covers Google, Cloudflare, Quad9, AdGuard, NextDNS, OpenDNS, AliDNS, Tencent DoH and others; add more as needed.'));
		o.placeholder = 'doh.example.net';
		var dohDomainOpt = o;

		o = s.taboption('network', form.DynamicList, 'doh_ip', _('DoH Direct-IP Blacklist (port 443)'),
			_('Public DoH resolver IPv4 addresses / CIDRs dropped on TCP/UDP port 443 for the PS Portal MAC, blocking IP-literal DoH such as https://1.1.1.1/dns-query. Preloaded with all known public DoH resolver IPs; add more as needed.'));
		o.placeholder = '1.1.1.1 or 1.1.1.0/24';
		var dohIpOpt = o;

		o = s.taboption('network', form.DynamicList, 'block_ip', _('Extra Blocked IPs / CIDRs (all ports)'),
			_('Additional IPv4 addresses or CIDR ranges dropped for the PS Portal MAC on all ports, e.g. hardcoded Sony / PlayStation CDN IPs. Avoid broad CDN ranges: some Sony hosts share IPs with Steam and other services.'));
		o.placeholder = '23.62.176.13 or 23.62.176.0/24';
		var blockIpOpt = o;

		o = s.taboption('general', form.Flag, 'auto_install_launcher', _('Auto-install Vulcan Launcher'),
			_('Off by default. When enabled, verifies that the configured Vulcan Launcher upstream release is still valid, then installs it over ADB and sets the HOME launcher after temporary root (fetching the verified upstream APK first if none is uploaded). Both APKs can be installed at any time after jailbreaking from the Runtime Assets tab.'));
		o.default = '0';
		o.rmempty = false;
		/* Existing router configs upgraded from older packages lack these
		 * keys; treat an unset value as the default '0' (disabled). */
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'auto_install_launcher');
			return (v === null || v === undefined || v === '') ? '0' : v;
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var autoLauncherOpt = o;

		o = s.taboption('general', form.Flag, 'auto_install_console', _('Auto-install PS Portal Console'),
			_('Off by default. When enabled, verifies that the configured PS Portal Console upstream release is still valid, then installs it and initializes permissions and the volume+/- hotkey after temporary root (fetching the verified upstream APK first if none is uploaded). Both APKs can be installed at any time after jailbreaking from the Runtime Assets tab.'));
		o.default = '0';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'auto_install_console');
			return (v === null || v === undefined || v === '') ? '0' : v;
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var autoConsoleOpt = o;

		o = s.taboption('general', form.ListValue, 'wake_app', _('App to open after wake-up'),
			_('On Portal wake-up or when the blue circular Sony home screen takes over, open the selected installed app by name. No system APK or component state is modified.') + ' ' +
			_('The refresh button to the right of this dropdown is only available when the Portal host is jailbroken and connected to the router network.'));
		o.value('off', _('Disabled (keep stock screen)'));
		o.value('auto', _('Auto (detect installed app)'));
		var initialWakeApp = self.wakeAppCurrentValue('global');
		if (initialWakeApp !== 'off' && initialWakeApp !== 'auto') {
			o.value(initialWakeApp, self.wakeAppCachedLabel(initialWakeApp));
		}
		o.default = 'auto';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			return self.wakeAppCurrentValue(section_id);
		};
		o.write = function(section_id, value) {
			var v = String(value || 'auto');
			if (v === 'off') {
				uci.set('psportal', section_id, 'wake_target_enable', '0');
			} else if (v === 'auto') {
				uci.set('psportal', section_id, 'wake_target_enable', '1');
				uci.set('psportal', section_id, 'wake_target', 'auto');
				uci.unset('psportal', section_id, 'wake_custom_activity');
			} else if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.$]+$/.test(v)) {
				uci.set('psportal', section_id, 'wake_target_enable', '1');
				uci.set('psportal', section_id, 'wake_target', 'custom');
				uci.set('psportal', section_id, 'wake_custom_activity', v);
			}
			return Promise.resolve();
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var wakeAppOpt = o;

		o = s.taboption('general', form.Flag, 'gate_on_ready', _('Skip exploit page when already jailbroken'),
			_('When the Portal is already jailbroken in the current boot cycle (ADB 5555 authorised with Vulcan/Console and HOME role ready), serve a local ready page instead of the exploit page and skip post-root setup. After a Portal reboot ADB resets, so the exploit page returns automatically for re-jailbreaking.'));
		o.default = '1';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'gate_on_ready');
			return (v === null || v === undefined || v === '') ? '1' : v;
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var gateOnReadyOpt = o;

		o = s.taboption('general', form.DummyValue, '_usage_note', _('How to Trigger'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="padding:8px 12px; background:#f6fbf7; border-left:4px solid #2e7d32; border-radius:4px; line-height:1.6;">' +
				_('Connect PS Portal to this network, then open Settings -> System -> Software Update -> View details -> Jailbreak.') + '<br/>' +
				_('After the temporary root completes, the Portal exposes root ADB on TCP port 5555; rebooting the Portal restores it.') +
				'</div>';
		};

		var assetStats = data[5] || [];
		o = s.taboption('assets', form.DummyValue, '_assets_manage', _('Runtime Assets'),
			_('Manage key and APK assets per row: view status, upload files and install or update APKs online. Nothing is installed automatically.'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return self.assetsManageHtml(assetStats, data[7] || {});
		};

		o = s.taboption('general', form.DummyValue, '_apk_deliver', _('Deliver APK to Portal'),
			_('Install an APK directly from your computer onto the jailbroken Portal over ADB. The APK is only buffered in router RAM (/tmp) and deleted immediately after installation; it is never written to flash or kept on the router.'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="padding:8px 12px; background:#fcfdff; border:1px solid #e2e8f0; border-radius:4px; line-height:1.6;">' +
				'<div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:5px 0;">' +
					'<label for="psportal-apk-deliver-file" style="font-weight:500;">' + _('Select APK file') + '</label>' +
					'<input type="file" id="psportal-apk-deliver-file" accept=".apk,application/vnd.android.package-archive" style="max-width:260px;" />' +
				'</div>' +
				'<p style="margin:6px 0; font-size:12px; color:#555;">' +
					_('Requires an active jailbreak (status ready). The APK is pushed to the Portal with adb, installed with pm install -r, and all temporary files are removed on both sides.') +
				'</p>' +
				'<div id="psportal-apk-deliver-status" style="font-size:12px; color:#2b6cb0; min-height:18px;"></div>' +
				'<button type="button" class="btn cbi-button-action" id="psportal-apk-deliver-btn" style="margin-top:4px;">' +
					_('Deliver and Install') + '</button>' +
			'</div>';
		};

		o = s.taboption('general', form.Button, '_check_btn', _('Service Self-Test'),
			_('Runs psportal-check to inspect the currently applied router state at any time; unsaved form drafts do not block it.'));
		o.inputtitle = _('Run Self-Test');
		o.inputstyle = 'action';
		o.onclick = L.bind(function() {
			return this.handleCheck(optRefs, isFw4);
		}, this);

		o = s.taboption('region', form.Flag, 'region_uc4', _('Enable UC4 Region Patch (Manual Only)'),
			_('Off by default. Enabling this switch only unlocks the manual Apply button; it NEVER modifies the Portal automatically. After Save & Apply, click "Apply UC4 Patch" to change the 3-byte SKU (JPN -> UC4, Wi-Fi country JP -> US) on a Japanese PS Portal so domestic 5 GHz channels 149-165 become available after a reboot.'));
		o.default = '0';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'region_uc4');
			return (v === null || v === undefined || v === '') ? '0' : v;
		};
		o.onchange = function() { setTimeout(refreshState, 0); };
		var regionUc4Opt = o;

		o = s.taboption('region', form.DummyValue, '_region_actions', _('Region Code Tools'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="padding:8px 12px; background:#fff8e6; border-left:4px solid #d97706; border-radius:4px; line-height:1.6; margin-bottom:10px;">' +
				_('Experimental and manual only: changing /mnt/vendor/persist/.sn.bin carries warranty, regional-regulation and PSN account risks, and requires an active jailbreak (ADB 5555). Backups are stored both on the Portal (/data/local/tmp/psportal-sn.bin.orig) and on the router (/etc/psportal/region-backup). Reboot the Portal for the Wi-Fi country code to take effect, and restore JPN before any official firmware update. Zero-risk alternative: set the main router 5 GHz channel to 36/40/44/48.') +
				'</div>' +
				'<div style="padding:8px 12px; background:#fcfdff; border:1px solid #e2e8f0; border-radius:4px; line-height:1.6;">' +
				'<p style="margin:0 0 8px; font-size:12px; color:#555;">' +
					_('Status, preview and restore are always available. Preview / Apply require the switch above to be enabled and saved. Apply and Restore stage a fixed 3-byte root task that runs on the next Portal jailbreak (no manual injection needed). An already patched (UC4) file is skipped without rewriting.') +
				'</p>' +
				'<button type="button" class="btn cbi-button-neutral" data-region-action="--status">' + _('Read Status') + '</button> ' +
				'<button type="button" class="btn cbi-button-neutral" data-region-action="--dry-run" data-region-patch="1">' + _('Preview Change') + '</button> ' +
				'<button type="button" class="btn cbi-button-action" data-region-action="--apply" data-region-patch="1">' + _('Apply UC4 Patch') + '</button> ' +
				'<button type="button" class="btn cbi-button-negative" data-region-action="--restore">' + _('Restore Original JPN') + '</button>' +
				'</div>';
		};

		o = s.taboption('cert', form.Flag, 'cert_auto_renew', _('Automatic TLS Leaf Renewal'),
			_('When enabled, psportal-cert --watch checks every 6 hours and automatically regenerates the 365-day eMudhra-signed leaf once the remaining validity reaches the threshold below. Requires the signing chain to be installed once via "Install Signing Chain".'));
		o.default = '1';
		o.rmempty = false;
		o.cfgvalue = function(section_id) {
			var v = uci.get('psportal', section_id, 'cert_auto_renew');
			return (v === null || v === undefined || v === '') ? '1' : v;
		};
		var certAutoRenewOpt = o;

		o = s.taboption('cert', form.Value, 'cert_renew_days', _('Auto-Renew Threshold (Days)'),
			_('Renew automatically when the TLS leaf has this many days or fewer remaining. Keep at least 7 days to allow for clock skew.'));
		o.datatype = 'range(1,180)';
		o.default = '30';
		o.rmempty = false;
		var certRenewDaysOpt = o;

		o = s.taboption('cert', form.DummyValue, '_cert_actions', _('Local Certificate Tools'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="padding:8px 12px; background:#eef6ff; border-left:4px solid #2b6cb0; border-radius:4px; line-height:1.6; margin-bottom:10px;">' +
				_('The TLS leaf is locally signed by the publicly disclosed eMudhra intermediate from mitmproxy v12.3.1 (SHA-256 pinned). That chain must be fetched and cached on the router once ("Install Signing Chain"); afterwards both automatic and manual renewal work fully offline. Renewal backs up the existing pair, mints a new 365-day P-256 leaf with the same 9 SANs, verifies key pairing and SANs, refreshes manifest.sha256 and restarts the service, with automatic rollback on failure. Never replace the leaf with a self-signed certificate: the PS Portal will reject it.') +
				'</div>' +
				'<div style="padding:8px 12px; background:#fcfdff; border:1px solid #e2e8f0; border-radius:4px; line-height:1.6;">' +
				'<button type="button" class="btn cbi-button-neutral" data-cert-action="--status">' + _('Read Certificate Status') + '</button> ' +
				'<button type="button" class="btn cbi-button-neutral" data-cert-action="--install-chain">' + _('Install Signing Chain') + '</button> ' +
				'<button type="button" class="btn cbi-button-action" data-cert-action="--renew --force">' + _('Renew Certificate Now') + '</button>' +
				'</div>';
		};

		optRefs = {
			certAutoRenewOpt: certAutoRenewOpt,
			certRenewDaysOpt: certRenewDaysOpt,
			enableOpt: enableOpt,
			macOpt: macOpt,
			lanOpt: lanOpt,
			spoofOpt: spoofOpt,
			portalOpt: portalOpt,
			blockWanOpt: blockWanOpt,
			netModeOpt: netModeOpt,
			triggerDomainOpt: triggerDomainOpt,
			blockedDomainOpt: blockedDomainOpt,
			blockExtDnsOpt: blockExtDnsOpt,
			blockDotOpt: blockDotOpt,
			blockIpv6Opt: blockIpv6Opt,
			dohDomainOpt: dohDomainOpt,
			dohIpOpt: dohIpOpt,
			blockIpOpt: blockIpOpt,
			fwModeOpt: fwModeOpt,
			autoLauncherOpt: autoLauncherOpt,
			autoConsoleOpt: autoConsoleOpt,
			wakeAppOpt: wakeAppOpt,
			gateOnReadyOpt: gateOnReadyOpt,
			regionUc4Opt: regionUc4Opt
		};

		/* LuCI 24.10 View.handleSaveApply calls ui.changes.apply() without
		 * returning its promise, which would race with psportal-setup and
		 * produce a second "applying settings" indicator. Take over the
		 * save+apply chain in the same ubus session:
		 * map.save() -> uci.commit('psportal') -> psportal-setup/teardown.
		 */
		this.handleSaveApply = function(ev, mode) {
			var curEnabled = enableOpt.formvalue('global');
			var curMac = String(macOpt.formvalue('global') || '').trim().toUpperCase();
			var curSpoof = String(spoofOpt.formvalue('global') || '').trim();
			var curAutoLauncher = autoLauncherOpt.formvalue('global');
			var curAutoConsole = autoConsoleOpt.formvalue('global');
			var curWakeApp = String(wakeAppOpt.formvalue('global') || 'auto');

			if (curWakeApp !== 'off' && curWakeApp !== 'auto') {
				if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.$]+$/.test(curWakeApp)) {
					return self.showErrorModal(_('Invalid wake target. Choose an installed APK or Auto mode.'));
				}
				var wakeApps = self.wakeAppsState || {};
				var targetPkg = curWakeApp.split('/')[0];
				if (wakeApps.ready && !wakeApps.packages[targetPkg]) {
					return self.showErrorModal(_('The selected wake target is not installed on the Portal (%s). Choose an installed APK or use Auto mode.').format(targetPkg));
				}
			}
			if (curEnabled === '1') {
				if (!curMac || curMac === '11:22:33:44:55:66') {
					return self.showErrorModal(_('A valid PS Portal MAC address is required before enabling the plugin.'));
				}
				if (sw2Ip && curSpoof === sw2Ip) {
					return self.showErrorModal(_('Dedicated DNS Channel IP conflicts with Switch 2 Blocker (%s).').format(sw2Ip));
				}
			}

			var cmd = curEnabled === '1' ? '/usr/bin/psportal-setup' : '/usr/bin/psportal-teardown';
			var applyConfig = function() {
				return self.handleSave(ev).then(function() {
					return callUciCommit('psportal');
				}).then(function(rc) {
					if (rc !== 0 && rc !== undefined) {
						throw new Error(_('Configuration command failed') + ': uci.commit=' + rc);
					}
					ui.showModal(_('Applying settings...'), [
						E('p', { 'class': 'spinning' }, _('Calling %s to apply network, DHCP and firewall settings...').format(cmd))
					]);
					return fs.exec(cmd, []);
				}).then(function(res) {
					var out = ((res && res.stdout || '') + (res && res.stderr || '')).trim();
					ui.hideModal();
					if (res && res.code !== 0) {
						ui.addNotification(null, E('p', _('Configuration command failed: %s').format(out)), 'error');
					} else {
						return uci.load('psportal', true).then(function() {
							/* We bypass ui.changes.apply(), so refresh the global
							 * "Unsaved Changes" indicator from the same ubus
							 * session explicitly. */
							return uci.changes();
						}).then(function(changes) {
							if (ui.changes && typeof ui.changes.renderChangeIndicator === 'function') {
								ui.changes.renderChangeIndicator(changes || {});
							}
							document.dispatchEvent(new CustomEvent('uci-applied'));
							refreshState();
							ui.addNotification(null, E('p', _('Settings applied successfully.')), 'info');
						});
					}
				}).catch(function(err) {
					ui.hideModal();
					ui.addNotification(null, E('p', _('Configuration command failed: ') + (err.message || err)), 'error');
				});
			};

			if (curAutoLauncher === '1' || curAutoConsole === '1') {
				ui.showModal(_('Verifying upstream sources...'), [
					E('p', { 'class': 'spinning' }, _('Checking that the selected auto-install APK upstream releases are still valid...'))
				]);
				return self.verifyAutoInstallSources(curAutoLauncher, curAutoConsole).then(function() {
					ui.hideModal();
				}, function(err) {
					ui.hideModal();
					return self.showErrorModal(err.message || String(err));
				}).then(applyConfig);
			}
			return applyConfig();
		};

		return m.render().then(function(node) {
			renderedNode = node;
			refreshState();
			/* Populate the wake-target dropdown on page load so its options
			 * always match the installed APKs and the saved value stays in sync. */
			self.refreshWakeApps(node, refreshState, optRefs);
			self.refreshPortalStatus(node);
			node.addEventListener('change', function() {
				setTimeout(refreshState, 0);
			});
			/* Delegated on the stable container: row statuses are updated in place. */
			var assetsBox = node.querySelector('#psportal-assets-manage');
			if (assetsBox) {
				assetsBox.addEventListener('click', function(ev) {
					var t = ev.target;
					if (!t || !t.getAttribute) return;
					if (t.id === 'psportal-assets-refresh-btn') {
						ev.preventDefault();
						return self.refreshAssetsAndUpdates(node);
					}
					var up = t.getAttribute('data-asset-upload');
					if (up) {
						ev.preventDefault();
						return self.handleAssetRowUpload(node, up);
					}
					var online = t.getAttribute('data-asset-online');
					if (online && !t.disabled) {
						ev.preventDefault();
						return self.handleApkOnlineUpdate(node, online);
					}
				});
			}
			var deliverBtn = node.querySelector('#psportal-apk-deliver-btn');
			if (deliverBtn) {
				deliverBtn.addEventListener('click', function(ev) {
					ev.preventDefault();
					return self.handleApkDeliver(node);
				});
			}
			var regionBtns = node.querySelectorAll('[data-region-action]');
			for (var k = 0; k < regionBtns.length; k++) {
				(function(btn) {
					btn.addEventListener('click', function(ev) {
						ev.preventDefault();
						return self.handleRegionAction(btn.getAttribute('data-region-action'), optRefs);
					});
				})(regionBtns[k]);
			}
			var certBtns = node.querySelectorAll('[data-cert-action]');
			for (var c = 0; c < certBtns.length; c++) {
				(function(btn) {
					btn.addEventListener('click', function(ev) {
						ev.preventDefault();
						return self.handleCertAction(btn.getAttribute('data-cert-action'), optRefs);
					});
				})(certBtns[c]);
			}
			var wakeAppSelect = self.getWakeAppSelect(node, optRefs);
			if (wakeAppSelect) {
				wakeAppSelect.addEventListener('change', function() {
					self.wakeAppUserChanged = true;
					setTimeout(refreshState, 0);
				});
				var field = wakeAppSelect.parentElement;
				if (field) {
					var inline = E('div', { 'style': 'display:flex; align-items:center; flex-wrap:wrap; gap:8px;' });
					field.insertBefore(inline, wakeAppSelect);
					inline.appendChild(wakeAppSelect);
					var wakeAppRefresh = E('button', {
						'type': 'button',
						'class': 'btn cbi-button-neutral',
						'id': 'psportal-wake-app-refresh',
						'title': _('The refresh button to the right of this dropdown is only available when the Portal host is jailbroken and connected to the router network.'),
						'style': 'padding:2px 8px; font-size:12px; white-space:nowrap;'
					}, _('Refresh installed APKs'));
					inline.appendChild(wakeAppRefresh);
					field.appendChild(E('div', {
						'id': 'psportal-wake-app-hint',
						'style': 'margin-top:4px; font-size:12px; color:#666;'
					}, _('Click the refresh button to load the app list.')));
					wakeAppRefresh.addEventListener('click', function(ev) {
						ev.preventDefault();
						return self.refreshWakeApps(node, refreshState, optRefs);
					});
				}
			}
			return node;
		});
	}
});
