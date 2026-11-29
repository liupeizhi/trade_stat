# 阶段一：构建
FROM node:22-alpine AS builder

WORKDIR /app

# 固定 pnpm 版本，与 package.json 的 packageManager 字段一致
RUN npm install -g pnpm@9.10.0

# 先装依赖（利用层缓存：源码变动不会导致重装）
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# 再拷源码并构建
COPY . .
RUN pnpm build

# 阶段二：运行
FROM nginx:1.19.2-alpine

WORKDIR /usr/share/nginx/html

# 只带走构建产物与 nginx 配置
COPY --from=builder /app/dist/ .
COPY nginx.conf /etc/nginx/conf.d/default.conf

RUN echo "Asia/shanghai" > /etc/timezone

EXPOSE 80
