# atelier-web

**Atelier 域:web** —— 单端口对外:通用**命令/查询/SSE/快照**四形状端点(路由从声明推导,**不写死业务 API**)+ 前端伺服。

作 git 子模块挂进变体域根:`src/web`。**web 是通用后端**,把当前挂载的域自动暴露出去,对任何变体一视同仁。

## 前端(重要)
web 只是后端。**前端各变体自持(in-repo,非本仓)**:变体在 `config.toml [web] dist_dir` 指向自己的前端构建产物,`build_web_app(..., dist_dir=cfg.web.dist_dir)`。留空则回落域内 `frontend/dist`。

## 导入约定
- 内核:绝对 `from atelier_core.core import …` / `from atelier_core.boot.composition import …`
- 跨域:相对 `from ..scheduler import …` / `from ..platform_adapters import …`

## 必带伙伴(共存组件)
- **scheduler**、**platform_adapters**(YouTube OAuth 端点 + 管线注册读取)
