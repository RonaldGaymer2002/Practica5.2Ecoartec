require('dotenv').config();
const express = require('express');
const path = require('path');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use('/img', express.static(path.join(__dirname, 'img')));

// Conexión e inicialización de la Base de Datos SQLite
const db = new Database('minibot.db');

// Crear las tablas si no existen
db.exec(`
  CREATE TABLE IF NOT EXISTS contactos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telefono TEXT UNIQUE NOT NULL,
    nombre TEXT NOT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS mensajes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contacto_id INTEGER NOT NULL,
    direccion TEXT CHECK(direccion IN ('in', 'out')) NOT NULL,
    texto TEXT,
    imagen_url TEXT,
    paso INTEGER NOT NULL,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (contacto_id) REFERENCES contactos(id)
  );

  CREATE TABLE IF NOT EXISTS solicitudes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contacto_id INTEGER NOT NULL,
    producto TEXT NOT NULL,
    estado TEXT CHECK(estado IN ('pendiente', 'confirmada')) DEFAULT 'pendiente',
    evento_id TEXT UNIQUE,
    creado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (contacto_id) REFERENCES contactos(id)
  );
`);

// Helper para obtener URL base
const getBaseUrl = (req) => {
  return `${req.protocol}://${req.get('host')}`;
};

// Endpoint POST /messages (Máquina de estados persistente)
app.post('/messages', (req, res) => {
  const { from, text } = req.body;

  if (!from || !text) {
    return res.status(400).json({ error: 'Faltan campos obligatorios: from y text' });
  }

  // Ejecutar toda la lógica de la interacción en una transacción síncrona
  const transaccion = db.transaction(() => {
    // 1. Obtener o crear contacto
    let contacto = db.prepare('SELECT * FROM contactos WHERE telefono = ?').get(from);
    if (!contacto) {
      db.prepare('INSERT INTO contactos (telefono, nombre) VALUES (?, ?)').run(from, '');
      contacto = db.prepare('SELECT * FROM contactos WHERE telefono = ?').get(from);
    }

    // 2. Gestionar el comando "reiniciar"
    if (text.toLowerCase() === 'reiniciar') {
      db.prepare('DELETE FROM mensajes WHERE contacto_id = ?').run(contacto.id);
      db.prepare("DELETE FROM solicitudes WHERE contacto_id = ? AND estado = 'pendiente'").run(contacto.id);
      db.prepare('UPDATE contactos SET nombre = ? WHERE id = ?').run('', contacto.id);
      
      const responseText = '¡Hola! Bienvenido a MiniBot. ¿Cuál es tu nombre?';
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'out', responseText, 1);
      return { response: { text: responseText } };
    }

    // 3. Obtener el último mensaje para determinar el paso actual
    const ultimoMensaje = db.prepare('SELECT * FROM mensajes WHERE contacto_id = ? ORDER BY id DESC LIMIT 1').get(contacto.id);

    // Caso A: No hay historial (Paso 1 inicial)
    if (!ultimoMensaje) {
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'in', text.trim(), 1);
      const responseText = '¡Hola! Bienvenido a MiniBot. ¿Cuál es tu nombre?';
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'out', responseText, 1);
      return { response: { text: responseText } };
    }

    const pasoActual = ultimoMensaje.paso;

    // Caso B: El último mensaje fue la pregunta del Paso 1 (Estamos esperando el nombre del usuario)
    if (pasoActual === 1) {
      const nombreUsuario = text.trim();
      db.prepare('UPDATE contactos SET nombre = ? WHERE id = ?').run(nombreUsuario, contacto.id);
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'in', nombreUsuario, 2);

      const responseText = `Hola ${nombreUsuario}, ¿qué producto te interesa comprar?`;
      const imageUrl = `${getBaseUrl(req)}/img/producto.png`;
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, imagen_url, paso) VALUES (?, ?, ?, ?, ?)').run(contacto.id, 'out', responseText, imageUrl, 2);

      return { response: { text: responseText, imageUrl } };
    }

    // Caso C: El último mensaje fue la pregunta del Paso 2 (Estamos esperando el producto)
    if (pasoActual === 2) {
      const producto = text.trim();
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'in', producto, 3);
      
      // Registrar la solicitud en la DB en estado 'pendiente'
      db.prepare('INSERT INTO solicitudes (contacto_id, producto, estado) VALUES (?, ?, ?)').run(contacto.id, producto, 'pendiente');

      const responseText = `¡Excelente elección! Hemos registrado tu solicitud para "${producto}" como pendiente.`;
      db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'out', responseText, 3);

      return { response: { text: responseText } };
    }

    // Caso D: Paso 3 o posterior (Flujo completo)
    const responseText = 'Tu solicitud ya está en proceso. Si deseas iniciar una nueva, responde con la palabra "reiniciar".';
    db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'in', text.trim(), 3);
    db.prepare('INSERT INTO mensajes (contacto_id, direccion, texto, paso) VALUES (?, ?, ?, ?)').run(contacto.id, 'out', responseText, 3);
    return { response: { text: responseText } };
  });

  try {
    const resultado = transaccion();
    return res.json(resultado.response);
  } catch (error) {
    console.error('Error procesando el mensaje:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
});

// Endpoint GET /solicitudes (Consulta directa a la DB para el CRM)
// Endpoint POST /webhook/confirmacion (Webhook Seguro e Idempotente)
app.post('/webhook/confirmacion', (req, res) => {
  const secretHeader = req.headers['x-webhook-secret'];

  // 1. Validación de Secreto
  if (!secretHeader || secretHeader !== process.env.WEBHOOK_SECRET) {
    return res.status(401).json({ error: 'no autorizado' });
  }

  const { evento_id, solicitud_id } = req.body;

  // 2. Validación de Datos
  if (!evento_id || !solicitud_id) {
    return res.status(400).json({ error: 'Faltan campos obligatorios: evento_id y solicitud_id' });
  }

  try {
    // 3. Mecanismo de Idempotencia: Verificar si el evento_id ya existe
    const eventoExistente = db.prepare('SELECT id FROM solicitudes WHERE evento_id = ?').get(evento_id);
    if (eventoExistente) {
      return res.status(200).json({ mensaje: 'Evento duplicado, ya procesado anteriormente' });
    }

    // 4. Actualización síncrona de la solicitud
    const resultado = db.prepare(`
      UPDATE solicitudes 
      SET estado = 'confirmada', evento_id = ? 
      WHERE id = ? AND estado = 'pendiente'
    `).run(evento_id, solicitud_id);

    if (resultado.changes === 0) {
      const solicitudExiste = db.prepare('SELECT id FROM solicitudes WHERE id = ?').get(solicitud_id);
      if (!solicitudExiste) {
        return res.status(404).json({ error: 'Solicitud no encontrada' });
      }
      return res.status(200).json({ mensaje: 'La solicitud ya estaba confirmada o no disponible' });
    }

    return res.status(200).json({ mensaje: 'Solicitud confirmada exitosamente' });
  } catch (error) {
    console.error('Error procesando confirmación de webhook:', error);
    return res.status(500).json({ error: 'Error interno de la base de datos' });
  }
});
// Endpoint GET /solicitudes (Consulta directa a la DB para el CRM)
app.get('/solicitudes', (req, res) => {
  try {
    const query = `
      SELECT 
        s.id,
        c.nombre AS contacto,
        c.telefono,
        s.producto,
        s.estado,
        s.evento_id,
        s.creado_en
      FROM solicitudes s
      JOIN contactos c ON s.contacto_id = c.id
      ORDER BY s.id DESC
    `;
    const filas = db.prepare(query).all();
    return res.json(filas);
  } catch (error) {
    console.error('Error al consultar solicitudes:', error);
    return res.status(500).json({ error: 'Error al consultar la base de datos' });
  }
});

// Endpoint GET /crm (Servir interfaz HTML estática)
app.get('/crm', (req, res) => {
  res.sendFile(path.join(__dirname, 'crm.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor de MiniBot corriendo en http://localhost:${PORT}`);
});
