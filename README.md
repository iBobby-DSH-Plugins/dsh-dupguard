# 重复输出防护

简体中文 · [English](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/README.en.md)

检测模型反复输出的文本和工具参数，截停异常生成并将纠正提示作为插件上下文注入下一步，不计作用户发言。

已在 DSH 0.4.0-rc.2 验证隔离 Web 加载、输出检测与真实宿主流式协议，尚未完成 Desktop 实测。

插件声明的 Node.js 版本范围 `>=20`

## 安装与使用

在 DSH Desktop 的「插件 → 添加插件 → Git 仓库」中粘贴以下地址，安装后完全退出并重新打开 DSH。

```text
https://github.com/iBobby-DSH-Plugins/dsh-dupguard.git
```

启用后自动生效。只安装一个版本，避免和上游共用同一命名空间。没有设置页，按需编辑当前 Profile 的 `cordis.patch.yml`。

```yaml
- id: dupguard
  config:
    monitorToolArguments: true
    whitespaceRun: 200
```

## 本仓库

默认检查工具参数，连续 200 个不可见字符也会触发。原有 `dupguard` 配置请合并，避免重复添加。检测在本机进行，截停日志可能包含输出片段。

历史回放覆盖 158,542 个块，28 起退化截停 26 起，其他正常块未见误报。此结果只代表该样本。

[阈值、回放数据与配置](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/docs/guard.zh.md) · [版本历史](https://github.com/iBobby-DSH-Plugins/dsh-dupguard/blob/main/CHANGELOG.md)

## 来源与许可

基于[zqh260619/dsh-dupguard](https://github.com/zqh260619/dsh-dupguard) · [MIT](LICENSE)
