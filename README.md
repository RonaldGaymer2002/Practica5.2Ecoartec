# MiniBot - Asistente Conversacional con Persistencia y CRM

Este es el proyecto **MiniBot**, desarrollado como parte de la práctica técnica para la pasantía. Consiste en un bot conversacional basado en estados, persistencia síncrona en SQLite, validación de autenticidad e idempotencia mediante webhooks de confirmación, y un panel de administración CRM en tiempo real.

---

## 🛠️ Arquitectura y Estructura del Proyecto

La estructura del proyecto está organizada de la siguiente manera:

```
PRÁCTICA5.2/
├── package.json          # Script de arranque y dependencias del sistema
├── .env                  # Variables de entorno críticas (Secretos y Puerto)
├── index.js              # Servidor Express principal, máquina de estados y base de datos
├── crm.html              # Frontend minimalista y responsivo en tiempo real
├── minibot.db            # Base de datos SQLite local autogenerada
└── img/                  # Directorio de recursos estáticos para el bot
    └── producto.png      # Imagen de catálogo servida por el bot en el Paso 2
```

---

## 🚀 Requisitos y Configuración de Dependencias

El sistema utiliza las siguientes librerías principales:
- **Express**: Framework web ligero para el enrutamiento y servicio de archivos estáticos.
- **better-sqlite3**: Driver síncrono ultra-rápido para SQLite, ideal para consistencia de datos y control secuencial en entornos conversacionales.
- **dotenv**: Gestor de carga de configuraciones y secretos desde archivos `.env`.
- **nodemon**: Herramienta de recarga automática en desarrollo.

### Variables de Entorno (`.env`)
Asegúrate de configurar los siguientes parámetros antes de arrancar:
```env
PORT=3000
WEBHOOK_SECRET=super_secret_webhook_key_2026
```

---

## 💾 Esquema de la Base de Datos (SQLite)

La persistencia se inicializa automáticamente al arrancar el servidor con las siguientes tablas:

1. **`contactos`**: Registra a los clientes únicos del chatbot.
   - `id` (INTEGER PRIMARY KEY)
   - `telefono` (TEXT UNIQUE)
   - `nombre` (TEXT)
   - `creado_en` (DATETIME)

2. **`mensajes`**: Bitácora del historial conversacional completo.
   - `id` (INTEGER PRIMARY KEY)
   - `contacto_id` (INTEGER FK)
   - `direccion` (TEXT: `'in'` o `'out'`)
   - `texto` (TEXT)
   - `imagen_url` (TEXT)
   - `paso` (INTEGER)
   - `creado_en` (DATETIME)

3. **`solicitudes`**: Entidad de negocio que gestiona las intenciones de compra del CRM.
   - `id` (INTEGER PRIMARY KEY)
   - `contacto_id` (INTEGER FK)
   - `producto` (TEXT)
   - `estado` (TEXT: `'pendiente'` o `'confirmada'`)
   - `evento_id` (TEXT UNIQUE)
   - `creado_en` (DATETIME)

---

## 🤖 Flujo de la Máquina de Estados Conversacional

El flujo conversacional gestiona 3 pasos a través del endpoint `POST /messages`:

- **Comando Especial (`reiniciar`)**: El usuario puede escribir "reiniciar" en cualquier momento para limpiar su historial y reabrir el flujo desde el Paso 1.
- **Paso 1: Saludo**: Saluda al usuario y le pregunta su nombre.
- **Paso 2: Registro de Nombre y Catálogo**: Recibe el nombre del usuario, actualiza su ficha de contacto, muestra el producto disponible y devuelve la URL local de la imagen correspondiente (`/img/producto.png`).
- **Paso 3: Compra y Solicitud Pendiente**: Recibe el producto de interés, registra la transacción en la tabla `solicitudes` con estado `pendiente` y responde confirmando el éxito.
- **Paso Post-Flujo**: Informa al usuario que su solicitud ya está siendo procesada e indica cómo reiniciar la conversación si así lo requiere.

---

## 🔒 Webhook e Idempotencia Fuerte (`POST /webhook/confirmacion`)

Permite que una pasarela externa confirme las solicitudes pendientes mediante los siguientes filtros:
1. **Autenticación Estricta**: Compara el encabezado `x-webhook-secret` con la variable de entorno `WEBHOOK_SECRET`. En caso de discrepancia, bloquea la acción inmediatamente retornando `401 Unauthorized`.
2. **Validación de Parámetros**: Valida que existan `solicitud_id` y `evento_id` en el cuerpo. De lo contrario, devuelve `400 Bad Request`.
3. **Control de Idempotencia**: Compara el `evento_id` entrante. Si ya existe en la base de datos, retorna un `200 OK` con un mensaje indicando que es duplicado de manera limpia sin lanzar excepciones ni alterar el estado.
4. **Mutación Segura**: Realiza un `UPDATE` síncrono sobre la solicitud cambiando el estado a `'confirmada'` y asociando el `evento_id`.

---

## 📊 Panel de Control CRM (`/crm`)

Diseñado con un estilo premium en **Modo Oscuro Glassmorphic**:
- Muestra el listado completo de solicitudes consultando directamente la base de datos (con `JOIN` de contactos) en tiempo real.
- Incluye badges/etiquetas estilizadas para estados `pendiente` (naranja/amarillo) y `confirmada` (verde).
- Dispone de un botón interactivo "Actualizar Datos" con micro-animaciones (spinner integrado) para recargar datos sin caché del navegador.

---

## ⚡ Guía Rápida de Verificación (Comandos cURL)

### 1. Iniciar Conversación (Paso 1)
```bash
curl -X POST http://localhost:3000/messages \
  -H "Content-Type: application/json" \
  -d '{"from": "555123456", "text": "hola"}'
```

### 2. Guardar Nombre (Paso 2)
```bash
curl -X POST http://localhost:3000/messages \
  -H "Content-Type: application/json" \
  -d '{"from": "555123456", "text": "Sofía"}'
```

### 3. Crear Solicitud (Paso 3)
```bash
curl -X POST http://localhost:3000/messages \
  -H "Content-Type: application/json" \
  -d '{"from": "555123456", "text": "Smart Assistant"}'
```

### 4. Intentar Confirmar Webhook sin Credenciales (401)
```bash
curl -X POST http://localhost:3000/webhook/confirmacion \
  -H "Content-Type: application/json" \
  -d '{"evento_id": "evt_777", "solicitud_id": 1}'
```

### 5. Confirmar Webhook con Éxito (200)
```bash
curl -X POST http://localhost:3000/webhook/confirmacion \
  -H "Content-Type: application/json" \
  -H "x-webhook-secret: super_secret_webhook_key_2026" \
  -d '{"evento_id": "evt_777", "solicitud_id": 1}'
```

### 6. Validar Idempotencia (Duplicado) (200)
Si repites la petición anterior, obtendrás:
```json
{ "mensaje": "Evento duplicado, ya procesado anteriormente" }
```
