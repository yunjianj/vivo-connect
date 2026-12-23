# 第三方许可声明

vivo Connect 是独立开发的非官方 Linux 客户端，与 vivo 无隶属关系。

| 组件 | 用途与来源 | 许可 |
| --- | --- | --- |
| ws | WebSocket 客户端。安装包附带 `ws-LICENSE`。 [上游源码](https://github.com/websockets/ws) | MIT |
| wpa_supplicant 和 wpa_cli | Wi-Fi Direct 使用按仓库补丁构建的 2.12 版。安装包附带上游 `README` 中的完整条款以及 `wpa_supplicant-COPYING`。 [上游源码](https://w1.fi/releases/wpa_supplicant-2.12.tar.gz) · [项目补丁](patches/wpa_supplicant-2.12-private-go.patch) | BSD-3-Clause |
| Qt 6 | 桌面程序动态链接系统库。 [Arch 构建与源码](https://gitlab.archlinux.org/archlinux/packaging/packages/qt6-base) · [Qt 上游源码](https://code.qt.io/cgit/qt/qtbase.git/) | 使用的模块提供 GPL-3.0 和 LGPL-3.0 许可 |
| FFmpeg | 投屏解码动态链接 Arch 系统提供的 libavcodec、libavutil 和 libswscale。 [Arch 包与版本](https://archlinux.org/packages/extra/x86_64/ffmpeg/) · [Arch 构建与源码](https://gitlab.archlinux.org/archlinux/packaging/packages/ffmpeg) · [FFmpeg 许可说明](https://ffmpeg.org/legal.html) | Arch 官方构建为 GPL-3.0-only |
| libfuse3 | 桌面拖放助手动态链接系统库。 [Arch 构建与源码](https://gitlab.archlinux.org/archlinux/packaging/packages/fuse3) · [上游源码](https://github.com/libfuse/libfuse) | libfuse3 库为 LGPL-2.1-only |
| libnl 和 OpenSSL | 独立无线组件动态链接系统的 libnl 和 libcrypto。 [libnl 的 Arch 构建与源码](https://gitlab.archlinux.org/archlinux/packaging/packages/libnl) · [OpenSSL 的 Arch 构建与源码](https://gitlab.archlinux.org/archlinux/packaging/packages/openssl) | 分别为 LGPL-2.1-only 和 Apache-2.0 |

Arch 安装包附带相关 GPL、LGPL 和 Apache 许可证文本。系统库的精确构建版本见安装包的 `.BUILDINFO`。应用源码和构建脚本见 [项目仓库](https://github.com/yunjianj/vivo-connect)。
