# 日本新建一户建购房流程追踪系统

这个项目用于追踪在日本购买新建一户建房子的详细流程，从看房到最终入住及维护。

## 功能特点

- 📋 完整的购房流程步骤追踪
- 💰 详细的费用明细记录
- 🏗️ 基于 Cloudflare Workers 和 D1 数据库
- 📱 响应式Web界面

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 创建 D1 数据库

```bash
npm run db:create
```

复制输出的 `database_id`，并更新 `wrangler.toml` 文件中的 `database_id` 字段。

### 3. 初始化数据库

```bash
npm run db:init
npm run db:seed
```

### 4. 本地开发

```bash
npm run dev
```

### 5. 部署到 Cloudflare

```bash
npm run deploy
```

## 购房流程概览

1. **准备与看房阶段**
2. **申请与审核阶段**
3. **合同签订阶段**
4. **施工与监督阶段**
5. **交付与登记阶段**
6. **入住与维护阶段**

## 数据库结构

- `phases` - 购房阶段
- `steps` - 详细步骤
- `cost_items` - 费用项目
- `user_progress` - 用户进度追踪

## 技术栈

- Cloudflare Workers
- Cloudflare D1 (SQLite)
- HTML/CSS/JavaScript
