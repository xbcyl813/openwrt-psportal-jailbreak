# openwrt-psportal-jailbreak

[简体中文](README.md) | [English](README.en.md)

> 把 [qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) 的 PlayStation Portal 临时 Root 方案搬进 OpenWrt 路由器：无需 ESP32-C3 / Windows 热点，不创建 WiFi/SSID，只隔离 Portal 的 DNS/NTP，并按 MAC 控制其 WAN 访问。

[![Build openwrt-psportal-jailbreak](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml/badge.svg)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml)
[![Release v0.1.4](https://img.shields.io/badge/release-v0.1.4-blue)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases/tag/v0.1.4)

支持 **OpenWrt 24.10.5（opkg / `.ipk`）** 与 **25.12.7（apk / `.apk`）**，含独立简体中文语言包 `luci-i18n-psportal-jailbreak-zh-cn`。上游资产同步记录见 [`UPSTREAM.json`](UPSTREAM.json)。

---

## 功能概览

- **单设备、多 Tab 管理**：LuCI「网络 → PS Portal Jailbreak」，必须先填写 Portal MAC 才能启用（安装后默认 `enabled=0`）；主页面负责启用与隔离模式，「详细阻断规则」Tab 管理全部域名/IP 规则，「区域码与信道（可选）」Tab 提供默认关闭的日版改美版区域码工具，「TLS 证书续期」Tab 提供本地自动/手动续签，「运行时资产」Tab 集中管理运行时资产状态与上传。
- **双链自动选择**：`auto_chain=1` 根据 Portal 更新检查返回的 product ID 自动分发 5.x 的 `www/` 链或 6.x / 7.3.0 的 `www-fw73/` 链；也可 `auto_chain=0` 固定单一链。
- **精准隔离、不打断局域网**：在 `br-lan` 上添加同网段别名 `spoof_ip`，通过 DHCP tag `pspp_tag` 仅向 Portal MAC 下发 option 6（DNS）/ 42（NTP）；主 `dnsmasq` 与 `uHTTPd` 仅按监听 IP 收窄（**绝不停止**），其他 LAN 设备与 LuCI 不受影响。
- **与 `luci-app-switch2-block` 共存**：启动序 `S95switch2-block` → `S96openwrt-psportal-jailbreak`；`spoof_ip` 自动避开对方地址，共享服务的收窄设置不会被覆盖。
- **越狱后自动装应用**：通过配对 `adbkey` 连 `TCP:5555`，自动安装 **Vulcan Launcher**（`dev.vulcanlauncher`）和 **PS Portal Console**（`cn.axi.psportal`，见 [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console)）；两个独立开关默认均开、至少保留一个开启；**不修改上游 `rc.sh`**。
- **Share 键回 Vulcan**：DualSense 分享键（`BTN_SELECT`）在控制台等前台唤起 Vulcan；设备侧 `portal-sharekey.sh` 精确匹配 `Wireless Controller` 并每 10 秒重开 `getevent`，路由器侧 `psportal-sharekey-guard` 在 Portal 框架软重启（Sony Logo → 登录界面）后约 10 秒自动重部署。
- **唤醒直达已安装应用（不写死包名，单一下拉按应用名选择）**：默认 `wake_target_enable=1`，设备侧 `portal-wake-target.sh` 监听屏幕唤醒与前台 Activity，一旦索尼原生 `com.playstation.qlite.qmaster`（蓝色圆形传送门主屏）出现，就打开路由器按 UCI 候选选出的**设备上实际已安装且可启动**的应用；不修改系统 APK 或组件状态。LuCI 主页面只用一个「唤醒后打开的应用」下拉框完成全部配置：`关闭（保持索尼原厂界面）`、`自动（按已安装应用选择，优先 Portal 控制台再 Vulcan）`，以及**所有越狱后安装的第三方 APK（显示真实应用名称 + 包名）**。`psportal-wake-apps` 经 ADB 读取 `pm list packages -3`、入口组件以及 APK `resources.arsc` 中 `labelRes` 对应的应用显示名（例如「Portal 控制台」「Vulcan」「月光·阿西西」「遥光」），按包路径与 `labelRes` 缓存到 `/tmp/psportal/wake-app-labels.json`；选中应用即写入 `wake_target=custom` 与 `wake_custom_activity`，选「关闭」则写 `wake_target_enable=0`。成功读取已安装列表后，未安装的当前目标会标注「当前设置，未安装」并禁止保存；Portal 离线无法核验时保留可选并显示风险提示。页面加载时不主动查询 ADB，已保存目标的应用名从 `/tmp/psportal/wake-app-labels.json` 本地缓存恢复；只有点击「刷新已安装 APK」才枚举设备（刷新期间按钮与下拉禁用并显示等待状态），该按钮仅当 Portal 已越狱且接入路由器所在网络时可用。
- **实时就绪门控**：`psportal-status` 每 6 秒评估 L0–L3 并原子写 `/tmp/psportal/portal_state.json`。就绪时 `info.json` 返回合法 6.0.0 签名清单，Portal 判定「已是最新」，不会反复弹更新页或「请连接互联网」；Portal 重启后 `ready=false` 自动恢复越狱页，**必须重新越狱，不提供持久跳过**。
- **从插件向 Portal 投递 APK**：LuCI 同源 `POST /cgi-bin/psportal-deliver`，经 `/tmp/psportal` tmpfs 中转后 `adb push` + `pm install -r`，HTTP/HTTPS 均可，上限 200 MB，两端临时文件在 `finally` 中清除，**APK 不落 overlay flash**。
- **本地 TLS 叶证书续期**：缓存一次 mitmproxy v12.3.1 公开的 eMudhra 中间签发链（SHA-256 固定校验）后，路由器可完全离线自动/手动重签 365 天叶证书，带双备份、SAN 与私钥配对复验、自动回滚与清单刷新，无需回到 PC 重编译。
- **模式自适应自检**：`psportal-check` 覆盖 DNS/端口/服务存活/防火墙策略/共存/后装应用/就绪门控/APK 投递/证书剩余天数，并按当前模式核验对应的分流与拦截规则。

---

## 网络隔离：模式与阻断规则

### 两种工作模式（`net_mode`）

| 模式 | WAN 行为 | 适用场景 |
|---|---|---|
| `block_wan`（默认） | 按 MAC 阻断全部 WAN 转发与 IPv6 ICMPv6（fw4/nftables 或 fw3/iptables），保留 LAN 通信 | 越狱后绝对禁止 OTA，保护最强 |
| `dns_redirect`（90DNS 旁路） | 仅 Sony / DoH 域及防绕过流量被拦，其余域名透传 WAN | 需要 Steam Link / Moonlight / RemoteLight 等第三方串流工具联网 |

### 详细阻断规则（LuCI「详细阻断规则」Tab）

| 规则类别 | UCI 键 | 初始默认值 | 处理方式 |
|---|---|---|---|
| 越狱触发域 | `trigger_domain` | 4 条：`dwc.dl.playstation.net`、`www.playstation.com`、`telemetry-web.api.playstation.com`、`ca.account.sony.com` | → `spoof_ip`（本地应答） |
| Sony / PlayStation 阻断域 | `blocked_domain` | 9 条，含 `auth.api.sonyentertainmentnetwork.com`、`gs2.ww.prod.dl.playstation.net.edgesuite.net`、`playstation.net`、`playstation.com`、`sony.com`、`sonyentertainmentnetwork.com` 等根后缀 | → `127.0.0.1`（后缀通配） |
| 公共 DoH 域名 | `doh_domain` | 16 条主流 DoH 后缀（`dns.google`、`cloudflare-dns.com`、`quad9.net`、`doh.pub`、`dns.alidns.com` 等） | → `127.0.0.1`（后缀通配） |
| 防绕过开关 | `block_ext_dns` / `block_dot` / `block_ipv6` | 均 `1` | 按 MAC DROP 外部 53、DoT 853、IPv6 ICMPv6 |
| DoH 直连 IP | `doh_ip` | 48 个公共 DoH IPv4/CIDR | 按 MAC DROP TCP/UDP 443（防 `https://1.1.1.1/dns-query`） |
| 自定义阻断 IP | `block_ip` | 空 | 按 MAC DROP 全端口（如硬编码的 Sony CDN IP） |

所有默认列表均显式预置在 `/etc/config/psportal`，可直接在页面增删；老配置在首次运行 `psportal-setup` 时自动迁移（旧 `block_domain` 转为 `doh_domain`）。规则只作用于 Portal 的专用 DNS 通道与 `portal_mac`，不影响其他 LAN 设备的主 `dnsmasq`。

### 抗变更能力与边界

- **Sony 换域名不改变阻断效果**：`info.json` 由路由器本地签名 JWT 提供、不回源 Sony；`blocked_domain` 含 `playstation.net` / `sony.com` 等根后缀通配，新增子域同样落 `127.0.0.1`；4 个触发域也全部本地应答，无法被用作动态下发通道。操作上请保留这些根后缀，不要精简为具体主机名。
- **`dns_redirect` 仍是黑名单模型**：无法穷尽所有 DoH 出口、Akamai/AWS 动态 CDN IP、未收录更新域或固件内 IP 直连更新端点；IP 直连需通过 `list block_ip` 补齐，且避免封大段 CDN（实测 `ca.account.sony.com` 与 `api.steampowered.com` 共用 IP `23.210.216.138`）。追求「绝不升级」请使用默认 `block_wan`。
- **串流范围**：PS Portal 的官方 PS5 串流与 PSN 登录依赖 PlayStation 域，`dns_redirect` 下仍不可用，主要面向第三方串流工具。
- **MAC 绑定**：所有防火墙规则按 `portal_mac` 生效；若更换 AP / 桥接方式或底座网口导致 MAC 变化，需重新核对 `portal_mac` 并重跑 `psportal-setup`。

---

## 安装与部署

### 1. 下载发布包

从 [Releases](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases) 取对应平台 zip：

- `openwrt-psportal-jailbreak-24.10.5-ipk.zip`
- `openwrt-psportal-jailbreak-25.12.7-apk.zip`

每个 zip 含主包、中文包、`SHA256SUMS`、`INSTALL.txt`、`psportal-deps`、`install.sh`。

### 2. 依赖与安装

包级强依赖（`Makefile DEPENDS`）：

| 包 | 依赖 |
|---|---|
| `openwrt-psportal-jailbreak` | `python3`, `python3-openssl`, `openssl-util`, `uci`, `dnsmasq`, `uhttpd`, `luci-base` |
| `luci-i18n-psportal-jailbreak-zh-cn` | `openwrt-psportal-jailbreak`, `luci-base` |

依赖检查与自动补足位于插件包外 [`preinstall/psportal-deps`](preinstall/psportal-deps)，额外覆盖 `adb`、`firewall4`（24.10，fw4/nftables）或 `firewall`（fw3/iptables）、Python SSL 模块（25.12 `py3-openssl` 别名）、本地证书续签所需的 `openssl-util` / `openssl` CLI，以及运行时命令 `uci`/`flock`/`ip`/`adb`/`openssl` 与三个 init 脚本；补足后再次复核 Python SSL 模块和 `openssl` CLI 可用。`install.sh` 自动识别 `opkg` / `apk`，先安装缺失依赖再装 zip 内的包。`psportal-check` 在 RUNTIME 段检查 `openssl` CLI（需 `openssl-util`），SSL 模块或 `openssl` CLI 缺失都会计入 `FAIL`。

在路由器上解压后以 root 执行：

```sh
sh install.sh            # 检查并自动安装缺失依赖，然后安装 zip 内的包
sh install.sh --check    # 仅检查依赖，不安装任何东西
```

`luci-app-switch2-block` 为共存插件，**不是依赖**。

### 3. 提供私有资产（公开发布包不含）

公开版**不含私钥与 Android APK**：`adbkey`、`leaf_key.pem`、`vulcan-launcher.apk`、可选的 `psportal-console.apk`。内置 `server.pem`（仅证书，无私钥）与 `adbkey.pub`，且 `adbkey.pub` 已注入两条链的 payload。

将私有文件放到路由器目录（如 `/tmp/psportal-assets`）后执行：

```sh
/usr/bin/psportal-assets --dir /tmp/psportal-assets
```

也可以在 LuCI 页面分块上传。`psportal-assets` 会先验 `adbkey`/`adbkey.pub` 配对、`server.pem`/`leaf_key.pem` 配对与 APK 完整性，全部通过后才写入并注入 `adbPubKey`、刷新 `manifest.sha256`。

### 4. 配置并启用

```sh
psportal-setup --mac XX:XX:XX:XX:XX:XX
# 可选参数：--spoof-ip IP --portal-ip IP --fw-mode nftables_d|firewall_user \
#           --net-mode block_wan|dns_redirect [--no-block-wan]
psportal-check
```

`portal_mac`：Wi-Fi 连接时填 Wi-Fi MAC，底座有线连接时填以太网基础 MAC。也可在 LuCI 页面完成同样操作。

### 5. 在 PS Portal 上触发

打开 **设置 → 系统 → 软件更新 → 查看详情 → Jailbreak**。成功后等待 ADB 自动安装应用；在 Console 界面按 DualSense **Share** 键（PS 键左侧小按钮）可回到 Vulcan Launcher。

---

## 界面与配置

- **LuCI 主页面**：启用开关、Portal MAC、LAN / 专用 DNS / Portal IP、网络隔离模式、`block_wan`（通过防火墙阻断 PS Portal 访问外网）、`fw_mode`（fw4 防火墙规则写入方式）、越狱后自动安装、唤醒后打开的应用（单一下拉：关闭 / 自动 / 已安装应用名称）与「刷新已安装 APK」按钮（仅在点击时经 ADB 枚举，带等待状态与可用性说明；页面重载从本地缓存恢复当前应用名）、环境状态中的运行时资产检查、APK 投递与服务自检。
- **「详细阻断规则」Tab**：上节列出的全部域名/IP 列表与防绕过开关，随 `net_mode` 自动灰显并显示当前生效范围。
- **「区域码与信道（可选）」Tab**：默认关闭的 `region_uc4` 开关与状态/预览/应用/恢复工具，见下节。
- **「TLS 证书续期」Tab**：自动续签开关与阈值、签发链安装及手动续签工具，见下节。
- **「运行时资产」Tab**：查看 ADB 密钥对、TLS 叶证书/私钥、Vulcan Launcher APK 与可选 Portal Console APK 的资产状态（可刷新），并从本机选择上传运行时资产；文件以正确权限落盘并自动刷新 payload 公钥。

### 主要 UCI 选项（`/etc/config/psportal`）

- 基础：`enabled`、`portal_mac`、`lan_ip`、`spoof_ip`、`portal_ip`
- 隔离策略：`net_mode`、`block_wan`、`fw_mode`、`block_ext_dns`、`block_dot`、`block_ipv6`
- 规则列表：`trigger_domain`、`blocked_domain`、`doh_domain`、`doh_ip`、`block_ip`
- 链路与资产：`auto_chain`、`www`、`www_legacy`、`jwt`、`cert`、`key`、`adb_key`、`state_dir`、`apk`、`gate_on_ready`
- 证书续期：`cert_auto_renew`（默认 `1`）、`cert_renew_days`（默认 `30`）、`cert_chain`（默认 `/etc/psportal/certs/emudhra_chain.pem`）
- 后处理：`auto_install_launcher`、`launcher_component`、`console_apk`、`console_package`、`console_activity`、`auto_install_console`、`wake_target_enable`（默认 `1`）、`wake_target`（默认 `auto`，可选 `console` / `vulcan` / `custom`）、`wake_custom_activity`（所选应用的 `package/Activity`，由单一下拉框自动写入；UCI 仍兼容 `console` / `vulcan` 旧值）
- 区域码（默认 `0`）：`region_uc4`、`region_backup_dir`（默认 `/etc/psportal/region-backup`）

追加硬编码 Sony CDN IP 的示例（用主 LAN DNS 查询当前官方解析结果，按需加入后重跑 `psportal-setup`）：

```sh
nslookup dwc.dl.playstation.net 192.168.10.1
uci add_list psportal.global.block_ip='<官方 IP 或 CIDR>'
uci commit psportal && psportal-setup
```

---

## 区域码与 5GHz 信道（可选、手动）

日版 PS Portal 的 Wi-Fi 国家码由 `/mnt/vendor/persist/.sn.bin` 偏移 `0x43–0x45` 的 3 字节区域标识决定（`JPN → JP`，锁定 36–48/DFS）。按阿西西提供的字典改为 `UC4 → US` 后支持国内 149–165 信道，需重启生效。此功能为**实验性、默认关闭、绝不自动触发**：

1. LuCI「区域码与信道（可选）」Tab 中开启 `region_uc4` 并保存，此操作只解锁手动按钮，不改设备；
2. 点击「查看状态」或「预览改动」做只读检查；
3. 手动点击「应用 UC4 修改」并确认后，`psportal-region --apply` 才执行：核对目标设备 → 三态幂等判定（已是 `UC4` 直接跳过，未知值拒绝）→ 双端 SHA256 校验备份 → 生成仅允许改写 `0x43–0x45` 的固定 root 任务并临时打开越狱页。在 Portal 上点一次「越狱」（或重启自动触发），内置 `rc.sh` root 钩子执行该任务并删除自身，页面/命令随后自动复验「仅 3 字节变化、其余 125 字节不变」并恢复就绪门控；失败由 root 任务自动回滚；
4. 随时可用「恢复原始 JPN」或 `psportal-region --restore` 还原（同样在下一次越狱经 root 钩子执行）。**官方系统升级前务必先恢复 `JPN` 再升级**。`--cancel` 可撤销待执行任务，`--finish` 可手动触发复验收尾。

`.sn.bin` 位于 persist 分区（`/dev/block/mmcblk0p38` → `/mnt/vendor/persist`），改后重启即持久生效，正常重启/断电不会回退；但官方系统升级或恢复出厂设置前仍应先还原 `JPN`。LuCI 按钮通过 rpcd ACL 白名单调用 `psportal-region`，无需手工注入或 root shell。`psportal-check` 只以 `[INFO]` 打印区域状态，不影响 `PASS/FAIL` 计数。

风险：涉及保修、地区法规与 PSN 账号，且依赖当前越狱的 ADB 通道。零风险替代是把主路由 5GHz 信道固定在 36/40/44/48。

---

## TLS 证书与本地续期

`server.pem` 是由 mitmproxy v12.3.1 公开的 eMudhra `EM OV TLS CA - G3C` 中间 CA 签发的 365 天 P-256 叶证书（`CN=dwc.dl.playstation.net`，含 9 个 SAN），链到 PS Portal 信任的 `emSign Root TLS CA - G3`。**不能用自签证书替代**。叶证书到期会导致 Portal WebView 报 `ERR_CERT_DATE_INVALID`，越狱页无法加载。

1. **一次性安装签发链**：在 LuCI「TLS 证书续期」Tab 点击「安装签发链」，或执行 `psportal-cert --install-chain`。它会从 mitmproxy v12.3.1 拉取并校验 SHA-256（`69df0127…c475c7dce9d`），连同中间 CA 私钥以 0600 缓存到 `/etc/psportal/certs/emudhra_chain.pem`；也可用 `--chain 本地文件` 离线导入。签发链**不进入公开仓库**。
2. **自动续签**：`cert_auto_renew=1` 时，`psportal-cert --watch` 每 6 小时检查一次；当剩余天数 ≤ `cert_renew_days`（默认 30）时自动生成新叶证书并替换，全程离线。
3. **手动续签**：LuCI 点击「立即续签证书」（二次确认），或执行 `psportal-cert --renew --force`；仅接近到期时可直接 `psportal-cert --renew`。执行前备份旧证书与私钥到 `/etc/psportal/cert-backup/<时间戳>/`，签发后校验私钥配对、9 个 SAN 与有效期，刷新 `manifest.sha256` 并重启服务；任一步失败自动回滚。
4. **状态查看**：`psportal-cert --status` 或 `psportal-check` 的 `[INFO]` 段显示剩余天数、链校验与 watcher 状态；剩余 ≤ 阈值时额外输出 `[WARN]`（不污染 `PASS/FAIL` 计数）。

---

## 网络拓扑

```mermaid
flowchart LR
    Portal["PS Portal<br/>(仅此一台 MAC)"] -->|DHCP option 6/42| DNS["spoof_ip<br/>pspp_server.py<br/>DNS 53 / NTP 123<br/>HTTP 80 / HTTPS 443"]
    Portal -->|其他 LAN 流量| LAN["br-lan"]
    Portal -.->|block_wan: MAC 级 DROP<br/>dns_redirect: 仅 Sony 域拦截| WAN["WAN / 互联网"]
    LAN --> Other["其他 LAN 设备<br/>主 dnsmasq / LuCI 正常"]
    DNS -.->|临时 Root 后 ADB :5555| Portal
```

---

## 常用命令

| 命令 | 用途 |
|---|---|
| `psportal-setup [--mac ...] [--net-mode ...]` | 配置别名 IP、DHCP tag、服务收窄与所选网络隔离策略，并启用服务 |
| `psportal-teardown` | 清理上述网络与防火墙配置并停用服务 |
| `psportal-assets --dir DIR` | 校验并安装私有密钥/APK，注入公钥、刷新清单 |
| `psportal-status --once\|--watch\|--json` | L0–L3 就绪评估，写 `/tmp/psportal/portal_state.json` |
| `psportal-postroot --watch` | 等待临时 Root 后经 ADB 自动安装已启用的应用 |
| `psportal-sharekey-guard` | 路由器侧保活设备端 Share 键与唤醒直达监听，并按 UCI 同步候选目标 |
| `psportal-wake-apps` | 经 ADB 枚举 Portal 上所有越狱后安装的第三方 APK、入口组件与真实应用名称（`resources.arsc` / `labelRes`，带缓存，JSON 输出供 LuCI 单一下拉选择） |
| `psportal-deliver-apk --ip IP --size N < app.apk` | 经 stdin 向 Portal 投递并安装 APK（`--token` 打印本地令牌） |
| `psportal-region --status\|--dry-run\|--apply\|--restore\|--finish\|--cancel` | 可选区域码工具（默认关闭；`--apply` 需先设 `region_uc4=1`；应用/恢复借内置 root 钩子在下一次越狱执行） |
| `psportal-cert --status\|--install-chain\|--renew\|--auto\|--watch` | 本地 TLS 叶证书状态、签发链缓存、手动/自动续签与 6h 定时看护 |
| `psportal-check` | 模式自适应自检，失败返回非 0 |
| `logread -f` / `tail -f /tmp/psportal/access.log` | 实时日志与访问记录 |

---

## 构建

- **GitHub Actions（发布自动触发）**：发布 Release 或 `workflow_dispatch` 传入 `release_tag` 后，矩阵构建 `24.10.5/ipk` 与 `25.12.7/apk`，缓存 SDK，执行 `check-psportal-ci.py deps` 与 `zip` 门禁，生成两个平台 zip 并挂载到 Release（不覆盖手写 Release Notes）。
- **本地 Docker**：需要镜像 `openwrt-sdk-builder:latest` 与命名卷 `pspp-openwrt-sdks`，执行 `bash build.sh`（加 `--sync` 会先同步上游资产）。

CI 门禁确保公开树与 zip 不含 `adbkey`、`leaf_key.pem`、Android APK 或任何 `PRIVATE KEY` 字符串；`server.pem` 仅含证书。

```text
.
├── openwrt-psportal-jailbreak/   # OpenWrt 包源码与 LuCI 页面
│   ├── Makefile                  # 主包 + 中文包定义与 DEPENDS
│   └── files/                    # init、UCI、脚本、CGI、www 链、证书、lmo
├── preinstall/psportal-deps      # 路由器侧依赖检查/自动安装（不进包）
├── scripts/
│   ├── sync-upstream.py          # 同步 qLiteOut 上游 www / JWT
│   ├── prepare-package.py        # 暂存资产与 SHA256 manifest
│   ├── build-lmo.py              # 从 po/ 编译中文 lmo 并检查覆盖率
│   ├── build-sdk.sh              # 用 OpenWrt SDK 编译 ipk / apk
│   ├── check-psportal-ci.py      # 依赖覆盖与敏感资产门禁
│   └── install-psportal-release.sh
├── .github/workflows/build.yml   # Release 触发的双版本自动编译
└── UPSTREAM.json                 # 上游同步溯源
```

---

## 注意事项

1. **临时 Root 只在内存生效**：PS Portal 完整重启后 `TCP:5555` 与 root 消失，需要重新走一次软件更新详情触发越狱；框架软重启由 `psportal-sharekey-guard` 自动恢复 Share 键与唤醒直达监听。
2. **先设置、后启用**：没有合法 `portal_mac` 时服务拒绝启动；`postinst` 也会默认禁用服务。
3. **opkg 整包升级**：`prerm` 会重置 `enabled` 并移除 `br-lan` 别名，升级前建议备份 `/etc/config/psportal`，装完回填并重跑 `psportal-setup`。
4. **路由器时钟与证书有效期**：证书校验要求系统时间正确，时钟未同步会影响 TLS 验证。叶证书有效期 365 天（当前至 2027-12-24 GMT），建议至少提前 30 天在 LuCI 安装签发链并开启自动续签；`server.pem` 与 `leaf_key.pem` 必须成对有效。
5. **唤醒目标与刷新列表独立**：所选唤醒应用持久保存在 UCI，重启插件或刷新页面均不失效，也不依赖点击「刷新已安装 APK」；若该 APK 在 Portal 上被卸载，设备侧守护会跳过并回到索尼原厂界面，需重新刷新列表并选择已安装的应用。
6. 本项目仅用于自有设备与技术研究，请遵守当地法律法规与 Sony 相关条款。

---

## 致谢

- [Sy1ens/qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) —— 原始 ESP32-C3 / Windows 热点越狱链
- [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console) —— PS Portal Console
- [xbcyl813/openwrt-nx2-zeldanotes](https://github.com/xbcyl813/openwrt-nx2-zeldanotes) —— 在线编译与依赖自愈方案参考
