# Voyager Improvements Implementation Plan

**Goal:** 校准科学状态并加入可退出恢复的三站导览。
**Architecture:** 保留单文件原生 JS/SVG；在当前未提交基线上定点修改，不改主题，不提交。
**Tech Stack:** HTML/CSS/JavaScript, Node tests, Hexo.

1. 核对 NASA 来源，修正文案与数据口径。
2. 统一仪器未知状态、发射前年龄、时间轴 ARIA。
3. 实现三站导览及完整状态恢复。
4. 用 Node 测试状态与导览，浏览器验证。
5. 更新 index.md 缓存版本，仅删除已确认的 public/box/astronomy/voyager.html 后 generate，验证产物。
