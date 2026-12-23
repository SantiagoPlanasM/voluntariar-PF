# COMO_CORRER_PRUEBAS.md — Un comando por tipo de prueba

> TP de Calidad, entregable "código de las pruebas: unitarias, integración, smoke, stress y esfuerzo; todas
> ejecutables con un comando". Todo corre igual en el pipeline (`.github/workflows/`) y en local.

## Requisitos

- **Node ≥ 22** e instalar las dependencias: `npm install` en `backend/` y en `frontend/`.
- **Para los tests del backend:** la base levantada, con `docker compose up -d db` en la raíz (PostgreSQL 18, la versión de
  producción, en `localhost:5432`).
- **Para la carga:** [k6](https://k6.io) instalado, o Docker con la imagen `grafana/k6` (abajo).

## Comandos

| Tipo | Comando | Dónde | Qué corre |
|---|---|---|---|
| **Unitarias + integración (API) del backend** | `npm test` | `backend/` | `node --test`: `test/unit/` y `test/integration/` contra PostgreSQL 18. Hasta el 22/12/2026 corrían también contra SQLite, y el informe habla de las dos (808 y 810 en el CI #15) |
| Con la zona horaria de Córdoba | `TZ=America/Argentina/Cordoba npm test` (en PowerShell: `$env:TZ='America/Argentina/Cordoba'; npm test`) | `backend/` | Detecta fechas corridas un día |
| **Cobertura del backend** | `node --test --experimental-test-coverage --test-coverage-include='src/**' --test-coverage-include='scripts/**'` | `backend/` | La misma medición que el CI |
| **Unitarias / componentes del frontend** | `npm test` | `frontend/` | Vitest + Testing Library (699) |
| **Cobertura del frontend** | `npm run test:coverage` | `frontend/` | Falla si las líneas bajan del 80 % |
| **Tipos** | `npm run typecheck` | `frontend/` | TypeScript 7 (nunca `npx tsc`) |
| **Scripts del pipeline** (gate, post-deploy, reporte de carga) | `node --test ".github/scripts/*.test.js"` y `node --test "load/lib/*.test.js"` | raíz | **Con comillas:** una carpeta suelta no anda (§189) |
| **Smoke** (solo lectura) | `API_URL=https://voluntariar-api-lxq7.onrender.com WEB_URL=https://voluntariar-g0u6.onrender.com node .github/scripts/post-deploy.js smoke` | raíz | `/health`, proyectos, estadísticas, portada y `/explore` |
| **E2E con Mercado Pago** | `API_URL=… E2E_EMAIL=… E2E_PASSWORD=… E2E_PROJECT_ID=… node .github/scripts/post-deploy.js e2e` | raíz | Necesita la cuenta voluntaria dedicada y el proyecto de prueba ("Test"), cuya ONG tiene que tener vinculada su cuenta de Mercado Pago (§220). Crea **una** donación pendiente (no paga) |
| **Stress** | `k6 run -e BASE_URL=http://localhost:3001 load/stress.js` | raíz | Rampa hasta 100 usuarios; umbral hasta 50 |
| **Esfuerzo sostenido** | `k6 run -e BASE_URL=http://localhost:3001 load/soak.js` | raíz | 20 usuarios × 10 min (`-e SOAK_DURATION=1m` para una prueba corta, que no es la oficial) |
| **Carga corta en producción** | `k6 run -e BASE_URL=https://voluntariar-api-lxq7.onrender.com load/prod.js` | raíz | 10 usuarios × 2 min. **Nunca después del 31/01/2027** |

**Stress y esfuerzo sostenido sin instalar k6** (Docker; en Windows, `host.docker.internal` llega a la API local):

```
docker run --rm -v "$PWD:/work" -w /work grafana/k6:2.3.0 run -e BASE_URL=http://host.docker.internal:3001 load/stress.js
```

**La API local para la carga** (una base aparte con datos de demo, sin servicios externos):

```
docker compose exec db createdb -U postgres carga
cd backend
DB_NAME=carga NODE_ENV=development node scripts/migrate.js
DB_NAME=carga NODE_ENV=development node scripts/seed.js
DB_NAME=carga NODE_ENV=development PORT=3001 node src/index.js
```

## En el pipeline

| Workflow | Cuándo | Qué hace |
|---|---|---|
| **CI** (`ci.yml`) | Cada push a `main` y cada PR | Backend contra PostgreSQL 18 × UTC y Córdoba, con cobertura (umbral 80 %); frontend (tests, cobertura, tipos y build); `npm audit`; SonarCloud + el gate del TP |
| **Deploy** (`deploy.yml`) | Cuando el CI de un push a `main` termina en verde (o a mano) | Deploy hooks de Render → espera el commit nuevo en `/health` → smoke → E2E de Mercado Pago |
| **Carga** (`load.yml`) | A mano ("Run workflow") | Stress + esfuerzo sostenido contra la API del runner; con la opción `produccion`, además la carga corta en Render |

Los reportes quedan en el **resumen de cada run** y como **artefactos**: `tap.txt` y `lcov.info` del backend, `junit.xml` y `coverage/` del frontend, y `stress`/`soak`/`prod` (`.md` y `.json`) de la carga.

## Regenerar el informe en PDF

Después de editar `docs/calidad/informe/INFORME_TP_CALIDAD.html` (por ejemplo, para completar la carátula):

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --no-pdf-header-footer --print-to-pdf="C:\…\docs\calidad\informe\INFORME_TP_CALIDAD.pdf" "file:///C:/…/docs/calidad/informe/INFORME_TP_CALIDAD.html"
```

O abrir el HTML en Chrome → Imprimir → Guardar como PDF (márgenes predeterminados, sin encabezados ni pies).
