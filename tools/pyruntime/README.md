# tools/pyruntime —— 材料解析的离线 Python 轮子

这些 wheel 只服务于**材料解析**里 `.pdf` 这一条路：`pypdf` 负责读 PDF，`cryptography` 负责解
AES 加密的 PDF（教材/扫描件里很常见，用户密码通常是空的）。它们**不是** DSH 运行时自带的包，
所以由插件自己管：第一次导入 PDF 时，宿主把这里的轮子装进 `<插件>/data/pylib`，之后
`python` 子进程通过 `PYTHONPATH` 优先用这一份——DSH 升级运行时、换一台机器都不会丢。

## 为什么不用 pip 现装

- 用户机器可能没网、或者 PyPI 很慢；
- DSH 升级运行时会把 `site-packages` 按 `runtime.json` 的清单重装，装在那儿的东西会没；
- 版本必须可复现，出问题好查。

## 目录里的东西

| 文件 | 用途 | 许可 |
|---|---|---|
| `pypdf-7.3.1-py3-none-any.whl` | PDF 文本/图片抽取 | BSD-3-Clause |
| `cryptography-51.0.1-cp311-abi3-win_amd64.whl` | AES 解密（abi3，CPython ≥ 3.11 通用） | Apache-2.0 / BSD-3-Clause |
| `cffi-2.1.1-cp31X-cp31X-win_amd64.whl` | cryptography 的运行时依赖（按 CPython 小版本编译） | MIT |
| `pycparser-3.12-py3-none-any.whl` | cffi 的依赖 | BSD-3-Clause |

`cffi` 备了 3.11 / 3.12 / 3.13 / 3.14 四个版本：`pip` 会按当前 Python 自己挑对得上的那个，
所以 DSH 把 Python 从 3.12 升到 3.13/3.14 也不用改代码；真遇到更新的版本（3.15+）或
非 win_amd64 平台，宿主会退回联网 `pip install`，再不行就报一条能看懂的错。

## 怎么升级

改了版本要**同时**改三处，否则指纹对不上会一直重装：

1. 这里换 wheel；
2. `src/host/parse.js` 的 `PDF_WHEELS`（同时用于指纹 `PDF_DEPS_REV`）；
3. `tools/setup-python.mjs` 的 `PDF_WHEELS`。

改完跑一次 `node tools/setup-python.mjs --force` 验证。
