# Vellum

自己的 Android PDF app：扫描、打开、改字、签名、合并、转换，全部在手机里处理。

最新版本：[Vellum-2.1.apk](Vellum-2.1.apk)（Android 8 以上）。下载后直接安装，盖过旧版就行；先删旧版的话，扫描过的文件会不见。

## 功能

- **扫描**：自动找纸边、连续拍、美白、高清字、做成 PDF
- **改字**：打开 PDF，点一行就改，可以拉大拉小；扫描件会先认字
- **转换**：图片、Word、Excel 转 PDF；PDF 转图片、长图、文字；扫描件变成可以找字
- **编辑**：批注、签名、合并、拆开、整理页面、压缩、加字、水印、页码、遮盖
- **管理**：列出手机里的文件、打印、加密码、去密码、回收站、自动传到自己的 Google Drive（要自己设置才会开）

## 里面有什么

| 位置 | 内容 |
| --- | --- |
| `app/www` | 画面和功能（HTML、CSS、JavaScript） |
| `app/src` | Android 部分（Java） |
| `app/fast.c` | 图像处理加速，编译后是 `app/www/fast.wasm` |
| `app/drive.gs` | 自动传 Google Drive 用的 Apps Script |
| `lib`、`opencv.js` | 用到的开源库，名单在 `lib/NOTICE.txt`，授权在 `lib/licenses` |

## 自己打包

在 Ubuntu 上先装好 Java，再装这些：

```bash
sudo apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java
```

然后在这个文件夹里：

```bash
app/build.sh 钥匙.p12 密码文件.txt opencv.js Vellum.apk 13 2.2
```

最后两个是版本号（每次都要比上次大）和版本名。

签名钥匙不在这里，要自己保管好。没有同一把钥匙，新版本就不能盖过旧版安装。
