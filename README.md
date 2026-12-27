# openwrt-psportal-jailbreak

> 把 [qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) 的 PlayStation Portal 临时 Root 方案搬进 OpenWrt 路由器：无需 ESP32-C3 / Windows 热点，不创建 WiFi/SSID，只隔离 Portal 的 DNS/NTP，并按 MAC 切断其 WAN 访问。

[![Build openwrt-psportal-jailbreak](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml/badge.svg)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/actions/workflows/build.yml)
[![Release v0.1.0](https://img.shields.io/badge/release-v0.1.0-blue)](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases/tag/v0.1.0)

支持 **OpenWrt 24.10.5（opkg / `.ipk`）** 与 **25.12.7（apk / `.apk`）**，含独立简体中文语言包 `luci-i18n-psportal-jailbreak-zh-cn`。上游资产同步记录见 [`UPSTREAM.json`](UPSTREAM.json)。

---

## 功能特性

- **单设备、单页管理**：LuCI「网络 → PS Portal Jailbreak」，必须先填写 Portal MAC 才能启用（安装后默认 `enabled=0`）。
- **双链自动选择**：`auto_chain=1` 根据 Portal 更新检查返回的 product ID 自动分发 5.x 的 `www/` 链或 6.x / 7.3.0 的 `www-fw73/` 链；也可 `auto_chain=0` 固定单一链。
- **精准隔离、不打断局域网**：在 `br-lan` 上添加同网段别名 `spoof_ip`，通过 DHCP tag `pspp_tag` 仅向 Portal MAC 下发 option 6（DNS）/ 42（NTP）；主 `dnsmasq` 与 `uHTTPd` 仅按监听 IP 收窄（**绝不停止**），其他 LAN 设备与 LuCI 不受影响。
- **两种可选网络隔离模式**（`net_mode`，与 `luci-app-switch2-block` 思路一致）：
  - `block_wan`（默认，最安全）：MAC 级 fw4/nftables 或 fw3/iptables 规则，阻断 Portal 的全部 WAN 转发与 IPv6 ICMPv6，同时保留 LAN 侧通信；
  - `dns_redirect`（90DNS 规则）：越狱触发域仍指向 `spoof_ip`，其余 PlayStation / Sony / CDN 域在本地重定向到 `127.0.0.1`，非 Sony 域名可正常访问 WAN，便于第三方串流工具联网；IPv6 与外部 DNS / DoT（53/853）仍按 MAC 强制阻断，默认 `list block_domain` 内置 16 条主流 DoH 域（含 `dns.google`、`cloudflare-dns.com`、`quad9.net`、`doh.pub`、`dns.alidns.com` 等），并内置约 50 个公共 DoH 解析器 IP/CIDR 按 MAC 阻断 TCP/UDP 443（防 `https://1.1.1.1/dns-query` 这类 IP 直连 DoH）；还可通过 `list block_ip` 追加任意 IPv4/CIDR 在所有端口阻断（例如硬编码的 Sony CDN IP）。
- **与 `luci-app-switch2-block` 共存**：启动序 `S95switch2-block` → `S96openwrt-psportal-jailbreak`；`spoof_ip` 自动避开对方地址，共享服务的收窄设置不会被覆盖。
- **越狱后自动装应用**：通过配对 `adbkey` 连 `TCP:5555`，自动安装 **Vulcan Launcher**（`dev.vulcanlauncher`）和 **PS Portal Console**（`cn.axi.psportal`，见 [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console)）；两个独立开关默认均开、至少保留一个开启；**不修改上游 `rc.sh`**。
- **Share 键回 Vulcan**：DualSense 分享键（`BTN_SELECT`）在控制台等前台唤起 Vulcan；设备侧 `portal-sharekey.sh` 精确匹配 `Wireless Controller` 并每 10 秒重开 `getevent`，路由器侧 `psportal-sharekey-guard` 在 Portal 框架软重启（Sony Logo → 登录界面）后约 10 秒自动重部署。
- **实时就绪门控**：`psportal-status` 每 6 秒评估 L0–L3 并原子写 `/tmp/psportal/portal_state.json`。就绪时 `info.json` 返回合法 6.0.0 签名清单，Portal 判定「已是最新」，不会反复弹更新页或「请连接互联网」；Portal 重启后 `ready=false` 自动恢复越狱页，**必须重新越狱，不提供持久跳过**。
- **从插件向 Portal 投递 APK**：LuCI 同源 `POST /cgi-bin/psportal-deliver`，经 `/tmp/psportal` tmpfs 中转后 `adb push` + `pm install -r`，HTTP/HTTPS 均可，上限 200 MB，两端临时文件在 `finally` 中清除，**APK 不落 overlay flash**。
- **自检**：`psportal-check` 覆盖 DNS/端口/服务存活/防火墙策略/共存/后装应用/就绪门控/APK 投递；`dns_redirect` 模式额外核验 90DNS 分流、非 Sony 域透传、外部 53/853 与 DoH IP 阻断。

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

## 依赖

包级强依赖（`Makefile DEPENDS`）：

| 包 | 依赖 |
|---|---|
| `openwrt-psportal-jailbreak` | `python3`, `python3-openssl`, `uci`, `dnsmasq`, `uhttpd`, `luci-base` |
| `luci-i18n-psportal-jailbreak-zh-cn` | `openwrt-psportal-jailbreak`, `luci-base` |

依赖检查与自动补足位于插件包外 [`preinstall/psportal-deps`](preinstall/psportal-deps)，额外覆盖：

- `adb`（越狱后自动安装应用、Share 守护与 APK 投递）
- `firewall4`（24.10，后端 `fw4`/nftables）或 `firewall`（fw3/iptables）
- Python SSL 模块（24.10 `python3-openssl`；25.12 `py3-openssl`）
- 运行时命令核验：`uci`、`flock`、`ip`、`adb`、Python `http.server/ssl/socketserver/urllib.parse` 及三个 init 脚本

`install.sh` 会自动识别 `opkg` / `apk`，先安装缺失依赖，再安装 zip 内的包。`luci-app-switch2-block` 为共存插件，**不是依赖**。

---

## 安装与部署

### 1. 下载发布包

从 [Releases](https://github.com/xbcyl813/openwrt-psportal-jailbreak/releases) 取对应平台 zip：

- `openwrt-psportal-jailbreak-24.10.5-ipk.zip`
- `openwrt-psportal-jailbreak-25.12.7-apk.zip`

每个 zip 含主包、中文包、`SHA256SUMS`、`INSTALL.txt`、`psportal-deps`、`install.sh`。

### 2. 安装依赖与包

在路由器上解压后以 root 执行：

```sh
sh install.sh            # 检查并自动安装缺失依赖，然后安装 zip 内的包
sh install.sh --check    # 仅检查依赖，不安装任何东西
```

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

## 常用命令

| 命令 | 用途 |
|---|---|
| `psportal-setup [--mac ...] [--net-mode ...]` | 配置别名 IP、DHCP tag、服务收窄与所选网络隔离策略，并启用服务 |
| `psportal-teardown` | 清理上述网络与防火墙配置并停用服务 |
| `psportal-assets --dir DIR` | 校验并安装私有密钥/APK，注入公钥、刷新清单 |
| `psportal-status --once\|--watch\|--json` | L0–L3 就绪评估，写 `/tmp/psportal/portal_state.json` |
| `psportal-postroot --watch` | 等待临时 Root 后经 ADB 自动安装已启用的应用 |
| `psportal-sharekey-guard` | 路由器侧保活设备端 Share 键监听 |
| `psportal-deliver-apk --ip IP --size N < app.apk` | 经 stdin 向 Portal 投递并安装 APK（`--token` 打印本地令牌） |
| `psportal-check` | 模式自适应自检（含 90DNS 分流核验），失败返回非 0 |
| `logread -f` / `tail -f /tmp/psportal/access.log` | 实时日志与访问记录 |

### 主要 UCI 选项（`/etc/config/psportal`）

`enabled`、`portal_mac`、`lan_ip`、`spoof_ip`、`portal_ip`、`net_mode`、`block_domain`、`block_ip`、`block_wan`、`fw_mode`、`auto_chain`、`www`、`www_legacy`、`jwt`、`cert`、`key`、`adb_key`、`state_dir`、`apk`、`auto_install_launcher`、`launcher_component`、`console_apk`、`console_package`、`console_activity`、`auto_install_console`、`gate_on_ready`。

追加硬编码 Sony CDN IP 的示例（用主 LAN DNS 查询当前官方解析结果，按需加入后重跑 `psportal-setup`）：

```sh
nslookup dwc.dl.playstation.net 192.168.10.1
uci add_list psportal.global.block_ip='<官方 IP 或 CIDR>'
uci commit psportal && psportal-setup
```

---

## 仓库结构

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

## 构建

- **GitHub Actions（发布自动触发）**：发布 Release 或 `workflow_dispatch` 传入 `release_tag` 后，矩阵构建 `24.10.5/ipk` 与 `25.12.7/apk`，缓存 SDK，执行 `check-psportal-ci.py deps` 与 `zip` 门禁，生成两个平台 zip 并挂载到 Release（不覆盖手写 Release Notes）。
- **本地 Docker**：需要镜像 `openwrt-sdk-builder:latest` 与命名卷 `pspp-openwrt-sdks`，执行 `bash build.sh`（加 `--sync` 会先同步上游资产）。

CI 门禁确保公开树与 zip 不含 `adbkey`、`leaf_key.pem`、Android APK 或任何 `PRIVATE KEY` 字符串；`server.pem` 仅含证书。

---

## 注意事项

1. **临时 Root 只在内存生效**：PS Portal 完整重启后 `TCP:5555` 与 root 消失，需要重新走一次软件更新详情触发越狱；框架软重启由 `psportal-sharekey-guard` 自动恢复 Share 键监听。
2. **先设置、后启用**：没有合法 `portal_mac` 时服务拒绝启动；`postinst` 也会默认禁用服务。
3. **opkg 整包升级**：`prerm` 会重置 `enabled` 并移除 `br-lan` 别名，升级前建议备份 `/etc/config/psportal`，装完回填并重跑 `psportal-setup`。
4. **路由器时钟**：证书校验要求系统时间正确（2026–2035），时钟未同步会影响 TLS 验证。
5. **`dns_redirect` 是黑名单模型**：内置 PlayStation / Sony / CDN 后缀、16 条主流 DoH 域、约 50 个公共 DoH 解析器 IP（仅 443）与外部 53/853、IPv6 阻断；但仍无法穷尽所有 DoH 出口、Akamai/AWS 动态 CDN IP 或未收录的更新域名，硬编码 Sony CDN IP 需通过 `list block_ip` 手工补齐；追求「绝不升级」请保持默认 `block_wan`。PS Portal 的 PS5 串流与 PSN 登录依赖 PlayStation 域，因此该模式下仍无法通过官方链路串流 PS5，主要面向 Steam Link / Moonlight / RemoteLight 等第三方串流工具。
6. 本项目仅用于自有设备与技术研究，请遵守当地法律法规与 Sony 相关条款。

---

## 致谢

- [Sy1ens/qLiteOut](https://codeberg.org/Sy1ens/qLiteOut) —— 原始 ESP32-C3 / Windows 热点越狱链
- [Axixi2233/psportal-console](https://github.com/Axixi2233/psportal-console) —— PS Portal Console
- [xbcyl813/openwrt-nx2-zeldanotes](https://github.com/xbcyl813/openwrt-nx2-zeldanotes) —— 在线编译与依赖自愈方案参考
