# SPDX-License-Identifier: UNLICENSED
# Place this directory at package/openwrt-psportal-jailbreak inside an OpenWrt SDK.
# Build-time assets (trusted TLS leaf, forged update JWT, exploit www/ with the
# bundled adbkey.pub injected, paired adbkey, Vulcan launcher APK) are staged
# into files/ by ../scripts/prepare-package.py before invoking the SDK.
include $(TOPDIR)/rules.mk

PKG_NAME:=openwrt-psportal-jailbreak
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=UNLICENSED

include $(INCLUDE_DIR)/package.mk

define Package/openwrt-psportal-jailbreak
  PKGARCH:=all
  SECTION:=net
  CATEGORY:=Network
  TITLE:=PlayStation Portal temporary-root DNS-channel appliance (OpenWrt)
  DEPENDS:=+python3 +python3-openssl +openssl-util +uci +dnsmasq +uhttpd +luci-base
endef

define Package/openwrt-psportal-jailbreak/description
 Replaces the ESP32-C3 / Windows hotspot of the PS Portal temporary-root
 project with an in-LAN dedicated DNS / HTTPS channel on the router.
 A same-subnet alias IP on br-lan serves DNS (53), SNTP (123), HTTP (80) and
 trusted HTTPS (443) only to the configured PS Portal MAC via DHCP option 6/42,
 while main dnsmasq and uHTTPd are narrowed by listen IP (never stopped), so
 other LAN clients and LuCI keep working normally. A MAC-based fw3/fw4 firewall
rule modeled on luci-app-switch2-block completely blocks the Portal from WAN.
After temporary root, an optional post-root helper connects over wireless ADB
using the bundled paired adbkey and automatically installs the bundled Vulcan
Launcher APK. Configuration is done via the LuCI page (Network -> PS Portal
Jailbreak) or 'psportal-setup'; disabled on install and requires the PS Portal
MAC first. Run the standalone preinstall/psportal-deps script on the router
BEFORE installing this package to check and install any missing dependencies
(including adb). Portal-side root is RAM-only.
endef

define Package/openwrt-psportal-jailbreak/conffiles
/etc/config/psportal
endef

define Package/openwrt-psportal-jailbreak/postinst
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	/etc/init.d/openwrt-psportal-jailbreak disable >/dev/null 2>&1 || true
	rm -rf /tmp/luci-indexcache /tmp/luci-modulecache/
	/etc/init.d/rpcd reload >/dev/null 2>&1 || true
fi
exit 0
endef

define Package/openwrt-psportal-jailbreak/prerm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	psportal-teardown >/dev/null 2>&1 || true
	/etc/init.d/openwrt-psportal-jailbreak disable >/dev/null 2>&1 || true
fi
exit 0
endef

define Build/Compile
endef

define Package/openwrt-psportal-jailbreak/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d $(1)/usr/bin $(1)/etc/psportal/region-backup $(1)/etc/psportal/certs $(1)/etc/psportal/cert-backup
	$(INSTALL_DIR) $(1)/usr/share/psportal/www $(1)/usr/share/psportal/www-fw73
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/psportal-jailbreak $(1)/www/cgi-bin
	$(INSTALL_DATA) ./files/etc/config/psportal $(1)/etc/config/psportal
	$(INSTALL_BIN) ./files/etc/init.d/openwrt-psportal-jailbreak $(1)/etc/init.d/openwrt-psportal-jailbreak
	$(INSTALL_BIN) ./files/usr/bin/psportal-setup $(1)/usr/bin/psportal-setup
	$(INSTALL_BIN) ./files/usr/bin/psportal-teardown $(1)/usr/bin/psportal-teardown
	$(INSTALL_BIN) ./files/usr/bin/psportal-check $(1)/usr/bin/psportal-check
	$(INSTALL_BIN) ./files/usr/bin/psportal-postroot $(1)/usr/bin/psportal-postroot
	$(INSTALL_BIN) ./files/usr/bin/psportal-status $(1)/usr/bin/psportal-status
	$(INSTALL_BIN) ./files/usr/bin/psportal-sharekey-guard $(1)/usr/bin/psportal-sharekey-guard
	$(INSTALL_BIN) ./files/usr/bin/psportal-wake-apps $(1)/usr/bin/psportal-wake-apps
	$(INSTALL_BIN) ./files/usr/bin/psportal-assets $(1)/usr/bin/psportal-assets
	$(INSTALL_BIN) ./files/usr/bin/psportal-deliver-apk $(1)/usr/bin/psportal-deliver-apk
	$(INSTALL_BIN) ./files/usr/bin/psportal-region $(1)/usr/bin/psportal-region
	$(INSTALL_BIN) ./files/usr/bin/psportal-cert $(1)/usr/bin/psportal-cert
	$(INSTALL_BIN) ./files/usr/bin/psportal-apk-update $(1)/usr/bin/psportal-apk-update
	$(INSTALL_BIN) ./files/usr/bin/psportal-console-update $(1)/usr/bin/psportal-console-update
	@chmod 700 $(1)/etc/psportal/certs $(1)/etc/psportal/cert-backup
	$(INSTALL_BIN) ./files/www/cgi-bin/psportal-deliver $(1)/www/cgi-bin/psportal-deliver
	$(INSTALL_DATA) ./files/usr/share/psportal/pspp_server.py $(1)/usr/share/psportal/pspp_server.py
	$(INSTALL_DATA) ./files/usr/share/psportal/info.json.jwt $(1)/usr/share/psportal/info.json.jwt
	$(INSTALL_DATA) ./files/usr/share/psportal/info.json.jwt.fw73 $(1)/usr/share/psportal/info.json.jwt.fw73
	$(INSTALL_DATA) ./files/usr/share/psportal/server.pem $(1)/usr/share/psportal/server.pem
	@if [ -f ./files/usr/share/psportal/leaf_key.pem ]; then $(INSTALL_CONF) ./files/usr/share/psportal/leaf_key.pem $(1)/usr/share/psportal/leaf_key.pem; fi
	@if [ -f ./files/usr/share/psportal/adbkey ]; then $(INSTALL_CONF) ./files/usr/share/psportal/adbkey $(1)/usr/share/psportal/adbkey; fi
	$(INSTALL_DATA) ./files/usr/share/psportal/adbkey.pub $(1)/usr/share/psportal/adbkey.pub
	@if [ -f ./files/usr/share/psportal/vulcan-launcher.apk ]; then $(INSTALL_DATA) ./files/usr/share/psportal/vulcan-launcher.apk $(1)/usr/share/psportal/vulcan-launcher.apk; fi
	@if [ -f ./files/usr/share/psportal/psportal-console.apk ]; then $(INSTALL_DATA) ./files/usr/share/psportal/psportal-console.apk $(1)/usr/share/psportal/psportal-console.apk; fi
	$(INSTALL_DATA) ./files/usr/share/psportal/manifest.sha256 $(1)/usr/share/psportal/manifest.sha256
	$(INSTALL_DATA) ./files/usr/share/psportal/portal-sharekey.sh $(1)/usr/share/psportal/portal-sharekey.sh
	$(INSTALL_DATA) ./files/usr/share/psportal/portal-wake-target.sh $(1)/usr/share/psportal/portal-wake-target.sh
	$(INSTALL_DATA) ./files/usr/share/psportal/portal-wake-targets.sh $(1)/usr/share/psportal/portal-wake-targets.sh
	$(INSTALL_DATA) ./files/usr/share/psportal/psportal-region-root.sh $(1)/usr/share/psportal/psportal-region-root.sh
	$(INSTALL_DATA) ./files/usr/share/psportal/www/index.html $(1)/usr/share/psportal/www/
	$(INSTALL_DATA) ./files/usr/share/psportal/www/v8prim.js $(1)/usr/share/psportal/www/
	$(INSTALL_DATA) ./files/usr/share/psportal/www/root_adb_payload.js $(1)/usr/share/psportal/www/
	$(INSTALL_DATA) ./files/usr/share/psportal/www/root_adb.js $(1)/usr/share/psportal/www/
	$(INSTALL_DATA) ./files/usr/share/psportal/www/root_ui.js $(1)/usr/share/psportal/www/
	$(INSTALL_DATA) ./files/usr/share/psportal/www-fw73/index.html $(1)/usr/share/psportal/www-fw73/
	$(INSTALL_DATA) ./files/usr/share/psportal/www-fw73/v8prim.js $(1)/usr/share/psportal/www-fw73/
	$(INSTALL_DATA) ./files/usr/share/psportal/www-fw73/root_adb_payload.js $(1)/usr/share/psportal/www-fw73/
	$(INSTALL_DATA) ./files/usr/share/psportal/www-fw73/root_adb.js $(1)/usr/share/psportal/www-fw73/
	$(INSTALL_DATA) ./files/usr/share/psportal/www-fw73/root_ui.js $(1)/usr/share/psportal/www-fw73/
	$(INSTALL_DATA) ./files/usr/share/luci/menu.d/luci-app-psportal-jailbreak.json $(1)/usr/share/luci/menu.d/
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/luci-app-psportal-jailbreak.json $(1)/usr/share/rpcd/acl.d/
	$(INSTALL_DATA) ./files/usr/share/luci-static/resources/view/psportal-jailbreak/main.js $(1)/www/luci-static/resources/view/psportal-jailbreak/
endef

$(eval $(call BuildPackage,openwrt-psportal-jailbreak))

define Package/luci-i18n-psportal-jailbreak-zh-cn
  PKGARCH:=all
  SECTION:=luci
  CATEGORY:=LuCI
  SUBCATEGORY:=Languages
  TITLE:=PlayStation Portal Jailbreak (Simplified Chinese)
  DEPENDS:=+openwrt-psportal-jailbreak +luci-base
endef

define Package/luci-i18n-psportal-jailbreak-zh-cn/description
 Simplified Chinese translation for the openwrt-psportal-jailbreak LuCI interface.
 Install this package to display the PS Portal Jailbreak page in Chinese.
endef

define Package/luci-i18n-psportal-jailbreak-zh-cn/postinst
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	rm -rf /tmp/luci-indexcache /tmp/luci-modulecache/
fi
exit 0
endef

define Package/luci-i18n-psportal-jailbreak-zh-cn/install
	$(INSTALL_DIR) $(1)/usr/lib/lua/luci/i18n
	$(INSTALL_DATA) ./files/usr/lib/lua/luci/i18n/psportal-jailbreak.zh-cn.lmo $(1)/usr/lib/lua/luci/i18n/
endef

$(eval $(call BuildPackage,luci-i18n-psportal-jailbreak-zh-cn))
