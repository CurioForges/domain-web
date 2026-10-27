# 通用控件

页面通过 `src/library.js` 引用公开组件；库内复合组件可以从 `src/ui` 引用基础组件。
组件接收数据与回调，不请求业务接口、不感知域名称。

## 选择与操作

- `Select`：只能选择已有值；`options` 接受字符串或 `{value, label, disabled}`。
- `ComboBox`：输入筛选已有值，也可以填写新值；与 `Select` 共用候选列表和浮层。
- `DropdownMenu`：执行操作，`items` 为 `{value, label, disabled, hidden, danger, onSelect}`；也可统一使用 `onAction(value)`。
  多选项展开菜单，只有一个选项时直接执行，不绘制多余箭头。
- `Select`、`ComboBox` 的 `onChange` 保持 React 表单事件，读取 `event.target.value`。
  `name`、`form`、`required` 用于原生表单提交与校验；下拉菜单不承担表单取值。
- 浮层由内部 `FloatingPanel` 统一处理定位、视口边界、滚动与窗口变化、外部点击、Escape 和监听清理。
  弹窗内的浮层挂到所属 `dialog`，避免内容区域的 overflow 裁切。

## 基础表单与按钮

- 输入使用 `Input`、`NumberInput`、`Textarea`；字段标题和帮助使用 `Field`。
- 多控件字段使用 `<Field group label="..." help="...">`，不会把标签错误绑定到某一个子控件。
- 复选使用 `Checkbox`，单选使用 `Radio`。传 `label` 时包含标签；不传时只生成选中控件，供账号卡片等复合组件组合。
- 操作使用 `Button`；自定义卡片点击区、状态触发器、文本按钮使用 `variant="plain"`，保留局部布局，不附加常规按钮的边框和高度。
- 展示仍使用 `Panel`、`Badge`、`Progress`、`EmptyState` 等公开基础组件。

页面可以定义布局和业务内容，不直接声明原生 input/select/textarea/button。原生元素留在基础组件实现内。
新增公开组件时，同时更新 `catalog.js`、组件展示页和库的导出检查。

## 验证

- `node --test tests/library.test.mjs tests/ui-boundaries.test.mjs` 检查导出、目录和正式页面的控件边界。
- `npm run build` 生成实际服务使用的 `dist`。
