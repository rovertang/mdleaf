# 相对链接

项目文档里最常见的链接形态：同目录、上级目录、锚点。

## 同目录

- [安装步骤](./install.md)
- [常见问题](./faq.md)
- [更新日志](../CHANGELOG.md)
- [主题预览](./themes/light.md)

## 上级与多级

- [返回工作区](../../README.md)
- [设计稿](./design/mockups/v2.md)

## 锚点

- [跳到「测试」](#测试)
- [跳到第二节](#第二节代码高亮)
- [大小写混合的锚点](#Mixed-Case-Anchor)

## 协议白名单

- 绝对地址：[https://example.com/docs](https://example.com/docs)
- 邮件：[mailto:hello@example.com](mailto:hello@example.com)
- 电话：[tel:+861000000000](tel:+861000000000)
- 自动链接：<https://spec.commonmark.org/0.31.2/>
- 自动邮箱：<hello@example.com>

## 需警惕的协议

- [看似正常但危险](javascript:alert(1))
- [数据 URI](data:text/html,<script>alert(1)</script>)
- [协议相对](//cdn.example.com/lib.js)

## 第二节：代码高亮

代码高亮由自研 tokenizer 完成，覆盖 bash / js / ts / python / rust / go / sql / json。

## Mixed Case Anchor

大小写不同的锚点在多数实现里按原样保留，少数实现会全部小写。
