# 修正代码块操作按钮的字体

## 问题分析

截图对应公开文章中的 119 行代码块。预览 10 行后，按钮写着“展开余下 109 行”。Chromium 报告该按钮使用 Microsoft YaHei UI，全屏查看里的按钮也回退到了系统字体。

Expressive Code 给外层容器设置了自己的界面字体。展开按钮声明的 `font-family: inherit` 继承了这个默认值。组件还用 `all: revert` 重置后代样式，全屏工具栏的原生按钮因此使用浏览器控件字体。

## 处理方法

在 `astro.config.mjs` 的 Expressive Code 配置里，将 `uiFontFamily` 指向博客已有的 `--font-sans`。在 `src/styles/expressive-code.css` 中让全屏工具栏按钮继承标题栏的字体。保留代码正文、文件名和语言徽标原有的等宽字体设置。站点切换为系统字体模式时，界面仍跟随全站配置。

只改组件字体不会改变代码内容、折叠阈值或行数。修改组件配置后若生成的 HTML 引用了旧版 `ec.*.css`，先运行 `pnpm exec astro sync --force` 刷新内容缓存，然后重新构建。

## 检查程序

`check_code_fonts.py` 使用 Playwright 打开本地正式预览，仅放行同源 GET 请求。它等待字体加载，再通过 Chromium 的 `CSS.getPlatformFontsForNode` 读取实际绘制字形的字体。脚本检查桌面和手机的展开按钮、选行复制、操作菜单、全屏工具栏及两种视图下的代码正文，最后验证展开和收起。测试以站点默认自定义字体模式为准。

```sh
pnpm run build
pnpm preview
```

另开终端运行以下命令。已有对应版本 Chromium 时可略去第一行，也可以通过 `--executable` 指定浏览器。

```sh
uv run --with playwright==1.57.0 python -m playwright install chromium
uv run check_code_fonts.py --screenshots .git
```

1440 和 390 像素视口的实测结果都是中文使用龚帆乐淘体，数字使用 Candy Beans，代码使用 JetBrains Mono。截图分别为 `code-font-1440.png` 和 `code-font-390.png`。省略 `--screenshots` 时仅执行检查。

## 复杂度

修复使用现有 CSS 字体变量，页面无需新增脚本或遍历代码行。对含 N 个 DOM 节点的页面，测试执行固定次数的选择器查询，每个视口最坏用时 O(N)。浏览器存储页面的空间为 O(N)，测试脚本只保留固定数量的目标和字体记录。
