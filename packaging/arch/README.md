# Arch Linux 软件包

## 本地版

`packaging/arch/PKGBUILD` 构建当前工作区源码，包括尚未提交的修改。先准备 Arch 构建依赖、当前锁文件对应的 npm 缓存，以及 `build/private-p2p/wpa_supplicant-2.12.tar.gz`。如果本机缺少缓存，可以在项目根目录联网准备一次。

```sh
npm ci --ignore-scripts
mkdir -p build/private-p2p
curl -fL https://w1.fi/releases/wpa_supplicant-2.12.tar.gz \
  -o build/private-p2p/wpa_supplicant-2.12.tar.gz
```

缓存就绪后，从项目根目录运行以下命令。构建使用本地 npm 缓存，并校验本地无线组件源码归档。

```sh
cd packaging/arch
makepkg
sudo pacman -U ./vivo-connect-0.3.4-1-x86_64.pkg.tar.zst
```

## GitHub 版

`packaging/arch/github/PKGBUILD` 可单独复制到空目录运行。它通过 GitHub 下载 `v0.3.4` 源码归档，校验归档后从上游获取无线组件和锁定版本的 `ws`，然后编译和测试。

```sh
cd packaging/arch/github
makepkg --syncdeps
sudo pacman -U ./vivo-connect-0.3.4-1-x86_64.pkg.tar.zst
```

## 构建选项

两份配方都生成 `vivo-connect` 软件包，请在各自目录构建。上传 MIME 数据由系统 `mailcap` 提供。USB 连接需要系统 `adb`，手机需通过 vivo 官方渠道安装互传。

在所选配方的目录可以指定桌面标识和图标。

```sh
VIVO_DESKTOP_ID=io.example.VivoConnect \
VIVO_ICON=/absolute/path/to/icon.png \
makepkg
```

`VIVO_DESKTOP_ID` 是反向域名形式的桌面文件 ID，同时用于 Wayland 应用标识；默认 `io.github.vivo_connect.VivoConnect`。图标名称为桌面标识加 `.app`，并提供前端和后端进程名对应的图标供系统监视器使用。`VIVO_ICON` 可指定 PNG 图标，默认使用项目图标。`VIVO_BUILD_JOBS` 控制并行构建数。

安装后从应用菜单或运行 `vivo-connect` 启动。程序、桌面文件、图标、运行模块和私有无线组件均由 pacman 管理；使用 `sudo pacman -R vivo-connect` 卸载。账号、配置和接收文件默认放在 `${XDG_DATA_HOME:-~/.local/share}/vivo-connect`，pacman 不会删除用户数据。如果希望继续使用源码运行时的账号和设置，可以在启动前设置 `VIVO_STATE_DIR` 指向原先的 `.vivo-connect` 目录。确认不再需要后，可自行删除相应用户数据目录。

可选登录浏览器和 USB 工具列在包的 optdepends 中；自动账号登录需要受支持的 Chromium 浏览器，USB 功能需要 Android platform-tools。Wi-Fi Direct 运行时需要系统 polkit 授权代理。

可在客户端的“Wi-Fi Direct 设置”中选择网卡并启用或移除可选系统服务，操作时需要一次系统授权。也可使用以下命令安装（先运行一次客户端生成用户配置）：

```sh
sudo python3 -I /usr/lib/vivo-connect/tools/install_p2p_service.py install \
  --user "$USER" --interface wlp2s0 --state-dir "$HOME/.local/share/vivo-connect"
```

网卡、状态目录应按实际配置填写。该服务将固定配置的无线助手复制到 `/usr/local/lib/vivo-connect-p2p`，后续日常启动不再需要 sudo/pkexec。服务模式的组不随 GUI 退出而撤销，但机器重启后的手机免扫码入组不作保证。卸载 pacman 软件包时会尝试同步移除该可选服务，并保留用户数据；如自动移除失败，可使用以下命令清理：

```sh
sudo python3 -I /usr/local/lib/vivo-connect-p2p/tools/install_p2p_service.py uninstall
```
