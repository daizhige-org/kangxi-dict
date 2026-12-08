# 康熙字典 网页版

从《康熙字典》电子版光盘（UniHan, KANGXI 1.0, 2000-10-1；同文书局石印本）提取数据，做成离线网页。

## 构建

```sh
pip install pycryptodome pillow
python3 extract_kangxi.py DISC1.iso DISC2.iso output   # 解密导出 → output/
python3 build_web.py output web                         # 转 PNG + 生成 JSON → web/img, web/data（约 270 MB）
python3 make_fonts.py SourceHanSerifSC-Regular.otf web    # 地区字形 webfont → web/fonts
python3 -m http.server -d web 8000                      # 浏览器打开 http://localhost:8000
```

`output/` 是生成物，不入库；`web/img`、`web/data` 也是生成物，但入库，供 GitHub Pages 直接发布。默认构建只生成网页需要的图：单字释义（修版）、字形、Commons 没有的 80 页整页；`--full` 生成全部（含原扫描单字图与全部 1683 页，约 1 GB）。必须经 HTTP 访问，直接双击 index.html 无法载入数据。

## 功能

界面：顶栏（目录、当前位置、页码跳转、检索、原书页、设置），左侧目录抽屉（部首／检索／页目），正文，右侧原书页。

- 一框检索（`/` 聚焦），按输入自动判断查法：汉字（可多字，含关联代换：简繁、正异、新旧·中日、古今、通假、正讹，在设置里勾选）、
  拼音（`zhong` / `zhong1` / `zhōng` / `lv`）、注音、笔顺（`12345` 或 `一丨丿丶乛`，前缀匹配）、总笔画（`9画`）、`U+4E00`；
  聚焦时下拉笔画键与注音键，并提示将按哪种方式检索。只有一个结果直接打开，否则列在“检索”栏
- 部首：214 部按笔画排列，选一部按余笔画列出字头；页目：卷首、各部首起页、附录
- 页码框：输入页码（1–1683）或字头位置号（如 `1447.250`）跳转
- 字头：字条图像（大小可调）、复制字条或字；系统字形、CD旧字形、CD新字形，编码、页码、部首笔画、读音、笔顺，
  地区字形、关联字、日文读音；底部按当前列表（部首、检索结果、本页）前后翻字
- 原书页：跟随当前字头，可单独翻页、点击放大，列出本页字头；也可在正文看整页
- 快捷键：`/` 检索，`T` 目录，`I` 原书页，`←` 下一字／下一页，`→` 上一字／上一页（直排书向左翻）
- 浅色／深色随系统或手选；设置与上次读到的字存在浏览器本地，首页可“接着读”

虚位字（页码末位为 1，原书未收的 4323 字）没有字条图像。

## 整页图像来自 Wikimedia Commons

Commons 上有同一套同文書局石印本的扫描（公有领域，6 册 PDF，内嵌 1424×2400 灰度图）：
`SSID-12848503_康熙字典_1.pdf` … `SSID-12848508_康熙字典_6.pdf`。
`data/commons_pages.json` 是本书页码 → (册, PDF 页) 的对照表，1683 页中 1603 页可用；
由 `commons_align.py` 对两边页面做图像指纹比对、逐页核验生成。

原书页从 `thumb.wikimedia.org` 加载这 1603 页的缩略图（平时 960px，放大与整页 1280px）。
Commons 没有的 80 页（部分卷首、原书缺页 119–124、1271–1274、空白页、书末检字 1632–1683）用本地图像，
可在修版/原扫描之间切换。

## 部署到 GitHub Pages

`web/` 就是完整的静态站点（约 270 MB，13 万个文件）。推送到 GitHub 后，在仓库 Settings → Pages
把 Source 设为 “GitHub Actions”；`.github/workflows/pages.yml` 会在每次推送 main 时发布 `web/`。
页面图像从 `thumb.wikimedia.org` 加载，其余资源都是相对路径，可部署在任意子路径下。

## 地区字形

单字信息保留光盘的旧字形、新字形原图，另加一栏“地区字形”，用现代字体显示该字的各地写法（做法参考 opencc.js.org/glyphs）：

- CJK 基本区 + 扩展 A（26,259 字）：`make_fonts.py` 把完整版思源宋体（Source Han Serif，OFL）子集化到这些字，
  保留 `locl` 特性，切成 18 个 woff2（约 11 MB）放在 `web/fonts/`；页面用 `lang`（zh-Hans / zh-Hant / zh-HK / ja / ko）
  选出简、繁、港、日、韩字形，写法相同的地区合并显示（`web/data/variants.json`，12,548 字各地写法不同）。
  按 OFL 保留字体名的要求，子集改名为 “KX Han Serif”。需用 Adobe 的完整版 OTF；Google Fonts 上的 Noto Serif SC 是删减版。
- 扩展 B（18,486 字）：Jigmo、Jigmo SC、Jigmo TC（CC0），打开扩展 B 字时才从 jigmo-webfonts CDN
  （`jigmo.digitalhumanities.dev`）加载，不放在本项目里。

光盘没有给扩展 B 字编码，其内码 `2-XXXX` 即 U+2XXXX：18,486 字中有 18,484 字的康熙位置号与 Unihan `kKangXi` 一致。
光盘把第 420 页的两字码位配反了，`build_web.py`（`CODE_SWAP`）予以对换，图像与位置不动：0420.160 是〔正字通〕所说
抇之讹字（扌日），即 𢪏 U+22A8F（大陆来源字号 GKX-0420.16 就取自此处）；0420.170 是正字 抇 U+6287（扌曰，戶骨切）。
另有 𦁟 U+2605F 码位无误，只是光盘位置号 0929.290（与 𦁞 重号），Unihan 作 0929.190。
这两个码位各地区字形交叉：大陆字形 U+6287 从曰、U+22A8F 从日，台湾字形相反，所以凭字体外观分辨不了。
`build_web.py` 据此补上这些字，所以它们也能搜索。
