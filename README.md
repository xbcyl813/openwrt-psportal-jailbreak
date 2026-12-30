# openwrt-psportal-jailbreak

[简体中文](README.md) | [English](README.en.md)

> 把 [qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) 的 PlayStation Portal 临时 Root 方案搬进 OpenWrt 路由器：无需 ESP32-C3 / Windows 热点，不创建 WiFi/SSID，只隔离 Portal 的 DNS/NTP，并按 MAC 控制其 WAN 访问。

[![Build openwrt-psportal-jailbreak](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml/badge.svg)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml)
[![Release v0.1.5](https://img.shields.io/badge/release-v0.1.5-blue)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases/tag/v0.1.5)

支持 **OpenWrt 24.10.5（opkg / `.ipk`）** 与 **25.12.7（apk / `.apk`）**，含独立简体中文语言包 `luci-i18n-psportal-jailbreak-zh-cn`。上游资产同步记录见 [`UPSTREAM.json`](UPSTREAM.json)。

---

## 一、功能概览

### 1. 网络隔离与阻断管理

**总体行为**：按 Portal MAC 单独下发 DNS/NTP 并控制其 WAN 访问，不创建 WiFi/SSID，也不影响其他 LAN 设备与 LuCI。触发域、Sony/DoH 域、DoH 直连 IP 与自定义阻断 IP 均预置且可按需增删，并与 `luci-app-switch2-block` 共存。

**默认策略与约束**：安装后默认关闭，须先填写 Portal MAC 再启用；提供「全部阻断 WAN」（默认，越狱后禁止 OTA）与「仅拦 Sony/DoH」（放行第三方串流工具联网）两种模式。

### 2. 越狱链与就绪门控

**总体行为**：按 Portal 更新检查返回的 product ID 自动选择对应固件版本的越狱链，也可固定单一链；就绪后由路由器本地签发更新清单，Portal 判定「已是最新」，不再反复弹更新页或提示无网络。

**默认策略与约束**：Portal 完整重启后须重新越狱，不提供持久跳过。

### 3. 运行时资产与 APK 部署

**总体行为**：ADB 密钥、TLS 叶证书/私钥与 Android APK 由用户自行提供，先验配对与完整性再安装，公开包不含这些文件。「运行时资产」页按密钥与 APK 两类逐行管理，每行直接查看状态、选择文件上传；两个 APK 行还整合上游版本提醒与在线安装/更新，未上传过时也可直接在线安装。后台定期检查 Portal 控制台与 Vulcan Launcher 上游发布，校验发布摘要与 APK 标识、备份旧版后再替换，Portal 就绪时一并安装到设备；也可从页面向 Portal 投递并安装 APK，经内存 tmpfs 中转、200 MB 上限，不写路由器闪存。

**默认策略与约束**：在线安装/更新始终由用户手动触发，后台仅提醒，不改动上游越狱脚本。越狱后自动安装 Vulcan Launcher 与 Portal 控制台的两个独立开关默认均不勾选，不硬性要求自动安装任一 APK（越狱后可随时从「运行时资产」页安装）；若勾选某项，保存前及越狱后安装前均会校验其 GitHub 上游源是否仍有效，失效则拒绝保存或跳过该项，未上传 APK 时可从已校验上游自动下载。

### 4. 唤醒直达与 Share 键

**总体行为**：不写死包名，不修改系统 APK 或组件状态，也不改变传送门点击后的 PSN 登录行为；监测屏幕唤醒与前台界面，在索尼原厂传送门主屏出现时，打开 UCI 候选中设备上实际已安装且可启动的应用。DualSense Share 键在控制台等前台唤起 Vulcan，框架软重启后自动恢复监听。

**配置方式**：主页面仅用一个「唤醒后打开的应用」下拉框即可配置：`关闭（保持索尼原厂界面）`、`自动（优先 Portal 控制台，其次 Vulcan）`，以及所有越狱后安装的第三方 APK（按 APK 真实应用名称显示）。页面加载时自动经 ADB 枚举已安装应用，下拉框右侧的「刷新已安装 APK」按钮可随时重新查询，刷新期间显示等待状态，按钮说明「刷新按钮仅当 Portal 主机已越狱且接入路由器所在网络时可用。」合并于该设置说明中。

**默认策略与约束**：目标保存在 UCI，插件重启或页面重载均不失效；已卸载目标禁止保存，运行时自动回退原厂界面。

### 5. 区域码与信道（可选）

**总体行为**：先只读查看状态与预览改动，再手动应用。应用前做双端 SHA256 校验备份，仅改写 3 字节区域标识，在下一次越狱经临时 root 钩子执行并复验，失败自动回滚，可随时恢复；官方系统升级前须先还原。

**默认策略与约束**：默认关闭、绝不自动触发。

### 6. TLS 证书本地续期

**总体行为**：一次性安装并校验签发链后，路由器可完全离线自动或手动重签叶证书，自动备份、复验私钥与 SAN、刷新清单，失败自动回滚，无需回到 PC 重编译。

### 7. 环境自检

**总体行为**：只读检查 DNS、端口、服务存活、防火墙策略、插件共存、后装应用、就绪门控、APK 投递、证书有效期与唤醒目标，并按当前隔离模式核验对应的分流与拦截规则，输出 PASS/FAIL/WARN/INFO。

**默认策略与约束**：随时可运行，不受页面未保存草稿拦截；反映路由器当前已生效状态。

---

## 二、网络隔离：模式与阻断规则

### 1. 两种工作模式（`net_mode`）

| 模式 | WAN 行为 | 适用场景 |
|---|---|---|
| `block_wan`（默认） | 按 MAC 阻断全部 WAN 转发与 IPv6 ICMPv6（fw4/nftables 或 fw3/iptables），保留 LAN 通信 | 越狱后绝对禁止 OTA，保护最强 |
| `dns_redirect`（90DNS 旁路） | 仅 Sony / DoH 域及防绕过流量被拦，其余域名透传 WAN | 需要 Steam Link / Moonlight / RemoteLight 等第三方串流工具联网 |

### 2. 详细阻断规则（LuCI「详细阻断规则」Tab）

| 规则类别 | UCI 键 | 初始默认值 | 处理方式 |
|---|---|---|---|
| 越狱触发域 | `trigger_domain` | 4 条：`dwc.dl.playstation.net`、`www.playstation.com`、`telemetry-web.api.playstation.com`、`ca.account.sony.com` | → `spoof_ip`（本地应答） |
| Sony / PlayStation 阻断域 | `blocked_domain` | 9 条，含 `auth.api.sonyentertainmentnetwork.com`、`gs2.ww.prod.dl.playstation.net.edgesuite.net`、`playstation.net`、`playstation.com`、`sony.com`、`sonyentertainmentnetwork.com` 等根后缀 | → `127.0.0.1`（后缀通配） |
| 公共 DoH 域名 | `doh_domain` | 16 条主流 DoH 后缀（`dns.google`、`cloudflare-dns.com`、`quad9.net`、`doh.pub`、`dns.alidns.com` 等） | → `127.0.0.1`（后缀通配） |
| 防绕过开关 | `block_ext_dns` / `block_dot` / `block_ipv6` | 均 `1` | 按 MAC DROP 外部 53、DoT 853、IPv6 ICMPv6 |
| DoH 直连 IP | `doh_ip` | 48 个公共 DoH IPv4/CIDR | 按 MAC DROP TCP/UDP 443（防 `https://1.1.1.1/dns-query`） |
| 自定义阻断 IP | `block_ip` | 空 | 按 MAC DROP 全端口（如硬编码的 Sony CDN IP） |

所有默认列表均显式预置在 `/etc/config/psportal`，可直接在页面增删；老配置在首次运行 `psportal-setup` 时自动迁移（旧 `block_domain` 转为 `doh_domain`）。规则只作用于 Portal 的专用 DNS 通道与 `portal_mac`，不影响其他 LAN 设备的主 `dnsmasq`。

### 3. 抗变更能力与边界

- **Sony 换域名不改变阻断效果**：`info.json` 由路由器本地签名 JWT 提供、不回源 Sony；`blocked_domain` 含 `playstation.net` / `sony.com` 等根后缀通配，新增子域同样落 `127.0.0.1`；4 个触发域也全部本地应答，无法被用作动态下发通道。操作上请保留这些根后缀，不要精简为具体主机名。
- **`dns_redirect` 仍是黑名单模型**：无法穷尽所有 DoH 出口、Akamai/AWS 动态 CDN IP、未收录更新域或固件内 IP 直连更新端点；IP 直连需通过 `list block_ip` 补齐，且避免封大段 CDN（实测 `ca.account.sony.com` 与 `api.steampowered.com` 共用 IP `23.210.216.138`）。追求「绝不升级」请使用默认 `block_wan`。
- **串流范围**：PS Portal 的官方 PS5 串流与 PSN 登录依赖 PlayStation 域，`dns_redirect` 下仍不可用，主要面向第三方串流工具。
- **MAC 绑定**：所有防火墙规则按 `portal_mac` 生效；若更换 AP / 桥接方式或底座网口导致 MAC 变化，需重新核对 `portal_mac` 并重跑 `psportal-setup`。

---

## 三、安装与部署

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

打开 **设置 → 系统 → 软件更新 → 查看详情 → Jailbreak**。成功后按需要在「运行时资产」页安装 Vulcan Launcher 与 Portal 控制台（或在主页面勾选对应的越狱后自动安装开关，需通过上游源有效性校验）；在 Console 界面按 DualSense **Share** 键（PS 键左侧小按钮）可回到 Vulcan Launcher。

---

## 四、界面与配置

### 1. LuCI 主页面

启用开关、Portal MAC、LAN / 专用 DNS / Portal IP、网络隔离模式、`block_wan`（通过防火墙阻断 PS Portal 访问外网）、`fw_mode`（fw4 防火墙规则写入方式）、越狱后自动安装（默认均关闭，勾选时校验对应上游源）、唤醒后打开的应用（单一下拉：关闭 / 自动 / 已安装应用名称，右侧附「刷新已安装 APK」按钮，页面加载时自动经 ADB 枚举、点击可重新查询，带等待状态；可用性说明合并在该设置描述中）、环境状态中的 4 项密钥运行时资产检查与就绪详情（`ADB：已就绪 | 启动器：已安装 | 控制台：已安装 | 默认桌面：已激活 | 快捷键：已激活`）、APK 投递与随时可运行的服务自检（不受页面未保存草稿拦截）。

### 2. 「详细阻断规则」Tab

上节列出的全部域名/IP 列表与防绕过开关，随 `net_mode` 自动灰显并显示当前生效范围。

### 3. 「区域码与信道（可选）」Tab

默认关闭的 `region_uc4` 开关与状态/预览/应用/恢复工具，见下节。

### 4. 「TLS 证书续期」Tab

自动续签开关与阈值、签发链安装及手动续签工具，见下节。

### 5. 「运行时资产」Tab

顶部按「已安装密钥4/4」统计必需资产（APK 不计入越狱必需项），并手动刷新资产与上游状态；密钥资产 4 行（ADB 私钥/公钥、TLS 叶私钥/证书链）提供状态查看与上传，APK 资产 2 行（vulcan启动器、Portal 控制台）整合状态、上游版本提示、上传与在线安装/更新，未上传过时也可直接在线安装，已是最新时「更新」按钮不可用；文件以正确权限落盘并自动刷新 payload 公钥。

### 6. 主要 UCI 选项（`/etc/config/psportal`）

- 基础：`enabled`、`portal_mac`、`lan_ip`、`spoof_ip`、`portal_ip`
- 隔离策略：`net_mode`、`block_wan`、`fw_mode`、`block_ext_dns`、`block_dot`、`block_ipv6`
- 规则列表：`trigger_domain`、`blocked_domain`、`doh_domain`、`doh_ip`、`block_ip`
- 链路与资产：`auto_chain`、`www`、`www_legacy`、`jwt`、`cert`、`key`、`adb_key`、`state_dir`、`apk`、`gate_on_ready`
- 证书续期：`cert_auto_renew`（默认 `1`）、`cert_renew_days`（默认 `30`）、`cert_chain`（默认 `/etc/psportal/certs/emudhra_chain.pem`）
- 后处理：`auto_install_launcher` / `auto_install_console`（默认均 `0`，可选；勾选时校验上游源）、`launcher_component`、`console_apk`、`console_package`、`console_activity`、`console_update_check`/`vulcan_update_check`（默认均 `1`，仅后台检查与提醒）、`console_update_interval`（小时，默认 `12`）、`console_update_repo`（默认 `Axixi2233/psportal-console`）、`vulcan_update_repo`（默认 `krishnanunnir/vulcan-launcher`）、`wake_target_enable`（默认 `1`）、`wake_target`（默认 `auto`，可选 `console` / `vulcan` / `custom`）、`wake_custom_activity`（所选应用的 `package/Activity`，由单一下拉框自动写入；UCI 仍兼容 `console` / `vulcan` 旧值）
- 区域码（默认 `0`）：`region_uc4`、`region_backup_dir`（默认 `/etc/psportal/region-backup`）

追加硬编码 Sony CDN IP 的示例（用主 LAN DNS 查询当前官方解析结果，按需加入后重跑 `psportal-setup`）：

```sh
nslookup dwc.dl.playstation.net 192.168.10.1
uci add_list psportal.global.block_ip='<官方 IP 或 CIDR>'
uci commit psportal && psportal-setup
```

---

## 五、区域码与 5GHz 信道（可选、手动）

### 1. 区域标识与启用条件

日版 PS Portal 的 Wi-Fi 国家码由 `/mnt/vendor/persist/.sn.bin` 偏移 `0x43–0x45` 的 3 字节区域标识决定（`JPN → JP`，锁定 36–48/DFS）。按阿西西提供的字典改为 `UC4 → US` 后支持国内 149–165 信道，需重启生效。此功能为**实验性、默认关闭、绝不自动触发**。

### 2. 应用与恢复步骤

1. LuCI「区域码与信道（可选）」Tab 中开启 `region_uc4` 并保存，此操作只解锁手动按钮，不改设备；
2. 点击「查看状态」或「预览改动」做只读检查；
3. 手动点击「应用 UC4 修改」并确认后，`psportal-region --apply` 才执行：核对目标设备 → 三态幂等判定（已是 `UC4` 直接跳过，未知值拒绝）→ 双端 SHA256 校验备份 → 生成仅允许改写 `0x43–0x45` 的固定 root 任务并临时打开越狱页。在 Portal 上点一次「越狱」（或重启自动触发），内置 `rc.sh` root 钩子执行该任务并删除自身，页面/命令随后自动复验「仅 3 字节变化、其余 125 字节不变」并恢复就绪门控；失败由 root 任务自动回滚；
4. 随时可用「恢复原始 JPN」或 `psportal-region --restore` 还原（同样在下一次越狱经 root 钩子执行）。**官方系统升级前务必先恢复 `JPN` 再升级**。`--cancel` 可撤销待执行任务，`--finish` 可手动触发复验收尾。

### 3. 持久化、权限与风险

`.sn.bin` 位于 persist 分区（`/dev/block/mmcblk0p38` → `/mnt/vendor/persist`），改后重启即持久生效，正常重启/断电不会回退；但官方系统升级或恢复出厂设置前仍应先还原 `JPN`。LuCI 按钮通过 rpcd ACL 白名单调用 `psportal-region`，无需手工注入或 root shell。`psportal-check` 只以 `[INFO]` 打印区域状态，不影响 `PASS/FAIL` 计数。

风险：涉及保修、地区法规与 PSN 账号，且依赖当前越狱的 ADB 通道。零风险替代是把主路由 5GHz 信道固定在 36/40/44/48。

---

## 六、TLS 证书与本地续期

### 1. 证书结构与过期影响

`server.pem` 是由 mitmproxy v12.3.1 公开的 eMudhra `EM OV TLS CA - G3C` 中间 CA 签发的 365 天 P-256 叶证书（`CN=dwc.dl.playstation.net`，含 9 个 SAN），链到 PS Portal 信任的 `emSign Root TLS CA - G3`。**不能用自签证书替代**。叶证书到期会导致 Portal WebView 报 `ERR_CERT_DATE_INVALID`，越狱页无法加载。

### 2. 一次性安装签发链

在 LuCI「TLS 证书续期」Tab 点击「安装签发链」，或执行 `psportal-cert --install-chain`。它会从 mitmproxy v12.3.1 拉取并校验 SHA-256（`69df0127…c475c7dce9d`），连同中间 CA 私钥以 0600 缓存到 `/etc/psportal/certs/emudhra_chain.pem`；也可用 `--chain 本地文件` 离线导入。签发链**不进入公开仓库**。

### 3. 自动续签

`cert_auto_renew=1` 时，`psportal-cert --watch` 每 6 小时检查一次；当剩余天数 ≤ `cert_renew_days`（默认 30）时自动生成新叶证书并替换，全程离线。

### 4. 手动续签

LuCI 点击「立即续签证书」（二次确认），或执行 `psportal-cert --renew --force`；仅接近到期时可直接 `psportal-cert --renew`。执行前备份旧证书与私钥到 `/etc/psportal/cert-backup/<时间戳>/`，签发后校验私钥配对、9 个 SAN 与有效期，刷新 `manifest.sha256` 并重启服务；任一步失败自动回滚。

### 5. 状态查看

`psportal-cert --status` 或 `psportal-check` 的 `[INFO]` 段显示剩余天数、链校验与 watcher 状态；剩余 ≤ 阈值时额外输出 `[WARN]`（不污染 `PASS/FAIL` 计数）。

---

## 七、网络拓扑

### 1. 流量与隔离路径

```mermaid
flowchart LR
    Portal["PS Portal<br/>(仅此一台 MAC)"] -->|DHCP option 6/42| DNS["spoof_ip<br/>pspp_server.py<br/>DNS 53 / NTP 123<br/>HTTP 80 / HTTPS 443"]
    Portal -->|其他 LAN 流量| LAN["br-lan"]
    Portal -.->|block_wan: MAC 级 DROP<br/>dns_redirect: 仅 Sony 域拦截| WAN["WAN / 互联网"]
    LAN --> Other["其他 LAN 设备<br/>主 dnsmasq / LuCI 正常"]
    DNS -.->|临时 Root 后 ADB :5555| Portal
```

---

## 八、常用命令

### 1. 命令速查表

| 命令 | 用途 |
|---|---|
| `psportal-setup [--mac ...] [--net-mode ...]` | 配置别名 IP、DHCP tag、服务收窄与所选网络隔离策略，并启用服务 |
| `psportal-teardown` | 清理上述网络与防火墙配置并停用服务 |
| `psportal-assets --dir DIR` | 校验并安装私有密钥/APK，注入公钥、刷新清单 |
| `psportal-status --once\|--watch\|--json` | L0–L3 就绪评估，写 `/tmp/psportal/portal_state.json` |
| `psportal-postroot --watch` | 等待临时 Root 后经 ADB 自动安装已启用的应用（需上游源有效；默认均不启用） |
| `psportal-sharekey-guard` | 路由器侧保活设备端 Share 键与唤醒直达监听，并按 UCI 同步候选目标 |
| `psportal-wake-apps` | 经 ADB 枚举 Portal 上所有越狱后安装的第三方 APK、入口组件与真实应用名称（从 `AndroidManifest.xml` 的 `android:label` 读取，资源引用再查 `resources.arsc`，带缓存，JSON 输出供 LuCI 单一下拉选择） |
| `psportal-deliver-apk --ip IP --size N < app.apk` | 经 stdin 向 Portal 投递并安装 APK（`--token` 打印本地令牌） |
| `psportal-region --status\|--dry-run\|--apply\|--restore\|--finish\|--cancel` | 可选区域码工具（默认关闭；`--apply` 需先设 `region_uc4=1`；应用/恢复借内置 root 钩子在下一次越狱执行） |
| `psportal-cert --status\|--install-chain\|--renew\|--auto\|--watch` | 本地 TLS 叶证书状态、签发链缓存、手动/自动续签与 6h 定时看护 |
| `psportal-apk-update --app console\|vulcan\|all --status\|--check\|--verify-source\|--apply\|--watch` | Console / Vulcan 上游更新跟踪（仅提醒）；`--verify-source` 校验上游发布是否仍有效（自动安装开关使用场景）；`--apply` 校验发布 SHA-256 与 APK 标识、备份并替换路由器 APK，Portal 就绪时一并安装到设备（`psportal-console-update` 为 Console 兼容入口） |
| `psportal-check` | 模式自适应自检，失败返回非 0 |
| `logread -f` / `tail -f /tmp/psportal/access.log` | 实时日志与访问记录 |

---

## 九、构建

### 1. GitHub Actions（发布自动触发）

发布 Release 或 `workflow_dispatch` 传入 `release_tag` 后，矩阵构建 `24.10.5/ipk` 与 `25.12.7/apk`，缓存 SDK，执行 `check-psportal-ci.py deps` 与 `zip` 门禁，生成两个平台 zip 并挂载到 Release（不覆盖手写 Release Notes）。

### 2. 本地 Docker

需要镜像 `openwrt-sdk-builder:latest` 与命名卷 `pspp-openwrt-sdks`，执行 `bash build.sh`（加 `--sync` 会先同步上游资产）。

### 3. CI 门禁与目录结构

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

## 十、注意事项

### 1. 临时 Root 只在内存生效

PS Portal 完整重启后 `TCP:5555` 与 root 消失，需要重新走一次软件更新详情触发越狱；框架软重启由 `psportal-sharekey-guard` 自动恢复 Share 键与唤醒直达监听。

### 2. 先设置、后启用

没有合法 `portal_mac` 时服务拒绝启动；`postinst` 也会默认禁用服务。

### 3. opkg 整包升级

`prerm` 会重置 `enabled` 并移除 `br-lan` 别名，升级前建议备份 `/etc/config/psportal`，装完回填并重跑 `psportal-setup`。

### 4. 路由器时钟与证书有效期

证书校验要求系统时间正确，时钟未同步会影响 TLS 验证。叶证书有效期 365 天（当前至 2027-12-24 GMT），建议至少提前 30 天在 LuCI 安装签发链并开启自动续签；`server.pem` 与 `leaf_key.pem` 必须成对有效。

### 5. 唤醒目标持久保存

所选唤醒应用持久保存在 UCI，重启插件或刷新页面均不失效；页面加载会自动刷新已安装应用列表，也可点击「刷新已安装 APK」手动重查；若该 APK 在 Portal 上被卸载，设备侧守护会跳过并回到索尼原厂界面，需重新刷新列表并选择已安装的应用。

### 6. 合规声明

本项目仅用于自有设备与技术研究，请遵守当地法律法规与 Sony 相关条款。

---

## 十一、致谢

### 1. 上游与参考项目

- [Sy1ens/qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) —— 原始 ESP32-C3 / Windows 热点越狱链
- [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console) —— PS Portal Console
- [xbcyl813/openwrt-nx2-zeldanotes](https://github.com/xbcyl813/openwrt-nx2-zeldanotes) —— 在线编译与依赖自愈方案参考
