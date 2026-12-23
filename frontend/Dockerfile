# El sitio: se compila con Node y lo sirve nginx. Es para las pruebas y para compose.yaml. En Render se publica como sitio
# estático, que en el plan gratis no se duerme.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# La dirección de la API queda escrita en el JavaScript, así que se elige al compilar.
ARG VITE_API_URL=http://localhost:3001/api
RUN npm run build
# Y en la política de nginx.conf, que solo deja hablar con esa: por http y por el WebSocket del chat.
RUN api="${VITE_API_URL%/api}" && sed -i "s#__API__#$api ws${api#http}#" nginx.conf

FROM nginx:1.30-alpine
COPY --from=build /app/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
