# ===============================
# 1. STAGE: BUILD
# ===============================.
FROM --platform=$BUILDPLATFORM node:20-alpine AS build

WORKDIR /app

# Paket dosyaları
COPY package*.json ./

RUN npm ci

# Kaynak kod
COPY . .

# Angular production build
RUN npm run build -- --configuration production

# ===============================
# 2. STAGE: NGINX
# ===============================
# Bu aşamada platform belirtilmez; Docker Buildx amd64 ve arm64 için 
# uygun nginx imajlarını otomatik çeker ve HTML dosyalarını içine kopyalar.
FROM nginx:alpine

# Default nginx config sil
RUN rm /etc/nginx/conf.d/default.conf

# Custom nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Angular build çıktısı
COPY --from=build /app/dist/autoDogFeedUIWiew/browser /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]