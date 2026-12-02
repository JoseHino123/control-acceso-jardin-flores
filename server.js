require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const multer = require('multer');
const os = require('os');

const app = express();
app.use(cors());
// Límite ampliado a 15mb para recibir capturas de INE en Base64 sin errores
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Asegurar que exista la carpeta 'uploads' en el servidor
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configuración de sesiones usando variable de entorno
app.use(session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: false }
}));

app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

// Conexión a MySQL usando variables de entorno (.env) y usuario personalizado
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    timezone: process.env.DB_TIMEZONE || '-08:00'
});

// Configuración de Multer para subir PDF y Excel (se guarda en disco y en memoria para BD)
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
        const nombreLimpio = Date.now() + '-' + file.originalname.replace(/\s+/g, '_');
        cb(null, nombreLimpio);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // Máximo 10 MB
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const permitidos = ['.pdf', '.xlsx', '.xls'];
        if (!permitidos.includes(ext)) {
            return cb(new Error('Solo se permiten archivos PDF (.pdf) o Excel (.xlsx, .xls).'));
        }
        cb(null, true);
    }
});

// Pantalla de error personalizada con el diseño del fraccionamiento
function pantallaError(titulo, mensaje, urlVolver) {
    return `
    <!DOCTYPE html>
    <html lang="es">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${titulo} - Priv. Jardín de las Flores</title>
        <link rel="stylesheet" href="/style.css">
    </head>
    <body>
        <header class="navbar">
            <div class="logo-container">
                <svg width="48" height="48" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M15 45L50 20L85 45" stroke="#D9534F" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
                    <rect x="25" y="45" width="50" height="40" rx="4" fill="#F7F3E8" stroke="#6B4E46" stroke-width="5"/>
                    <rect x="42" y="55" width="16" height="16" fill="#B39997" stroke="#6B4E46" stroke-width="3"/>
                </svg>
                <div>
                    <h1>Priv. Jardin de las Flores</h1>
                    <span>Caseta de Vigilancia y Control de Acceso</span>
                </div>
            </div>
        </header>

        <main class="auth-container">
            <section class="card auth-card" style="border-top-color: var(--rojo-techo); text-align: center;">
                <div style="font-size: 3rem; margin-bottom: 0.5rem;">⚠️</div>
                <h2 style="color: var(--rojo-techo); border-bottom: none; margin-bottom: 0.5rem;">${titulo}</h2>
                <p style="color: var(--texto-oscuro); margin-bottom: 1.8rem; line-height: 1.5;">
                    ${mensaje}
                </p>
                <a href="${urlVolver}" class="btn-primary" style="display: block; text-decoration: none;">
                    Volver e intentar de nuevo
                </a>
            </section>
        </main>
    </body>
    </html>
    `;
}

// ================= RUTAS PÚBLICAS =================
app.get('/style.css', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'style.css'));
});

app.get(['/login', '/login.html'], (req, res) => {
    if (req.query.returnTo && req.query.returnTo.startsWith('/pase/')) {
        req.session.returnTo = req.query.returnTo;
    }
    if (req.session.userId) {
        const destino = req.session.returnTo || '/';
        delete req.session.returnTo;
        return res.redirect(destino);
    }
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get(['/registro', '/registro.html'], (req, res) => {
    if (req.session.userId) return res.redirect('/');
    res.sendFile(path.join(__dirname, 'public', 'registro.html'));
});

// Pantalla de verificación y control móvil de Pase Digital (al escanear QR)
app.get('/pase/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query(
            `SELECT v.*, r.nombre_propietario 
             FROM visitas v 
             LEFT JOIN residentes r ON v.numero_casa_destino = r.numero_casa 
             WHERE v.id_visita = ?`,
            [id]
        );

        if (rows.length === 0) {
            return res.status(404).send(
                pantallaError('Pase no encontrado', 'El código QR escaneado no corresponde a ninguna visita registrada.', '/login')
            );
        }

        const v = rows[0];
        const esActiva = v.estado === 'En curso';
        const esPendiente = v.estado === 'Pendiente';
        const colorBorde = esActiva ? 'var(--verde-ok)' : (esPendiente ? '#D99B26' : '#777');
        const claseInsignia = esActiva ? 'activa' : (esPendiente ? 'adeudo' : 'finalizada');
        const textoInsignia = esActiva
            ? 'PASE VÁLIDO • VISITA EN CURSO'
            : (esPendiente ? 'PENDIENTE DE AUTORIZACIÓN EN CASETA' : 'VISITA FINALIZADA');

        const fechaEntrada = new Date(v.fecha_entrada).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
        const fechaSalida = v.fecha_salida 
            ? new Date(v.fecha_salida).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) 
            : 'Pendiente de salida';

        const rol = req.session.tipoUsuario || null;
        const esPersonalCaseta = (rol === 'admin' || rol === 'guardia');

        const bloqueIneHTML = v.foto_ine
            ? `
                <div style="margin-top: 1rem; text-align: center; border-top: 1px dashed #D6CBBF; padding-top: 0.8rem;">
                    <strong style="display:block; margin-bottom: 0.4rem; color: var(--cafe-madera);">Identificación Oficial (INE):</strong>
                    <img src="${v.foto_ine}" alt="INE Visitante" style="max-width: 100%; border-radius: 8px; border: 2px solid var(--cafe-madera);">
                </div>
              `
            : (esPersonalCaseta
                ? `
                    <div style="margin-top: 1rem; text-align: center; border-top: 1px dashed #D6CBBF; padding-top: 0.8rem;">
                        <p style="font-size: 0.85rem; color: #777; margin-bottom: 0.5rem;">Sin identificación INE escaneada aún.</p>
                        <label class="btn-secondary" style="display: block; cursor: pointer; text-align: center;">
                            Escanear / Tomar Foto de INE
                            <input type="file" accept="image/*" capture="environment" onchange="subirIneMovil(event)" hidden>
                        </label>
                    </div>
                  `
                : '');

        let panelAccionMovil = '';
        if (!req.session.userId) {
            panelAccionMovil = `
                <div style="margin-top: 1.3rem; text-align: center; border-top: 1px dashed #D6CBBF; padding-top: 1rem;">
                    <p style="font-size: 0.85rem; color: #6B4E46; margin-bottom: 0.7rem;">
                        ¿Eres el guardia en turno? Inicia sesión para escanear INE y autorizar el acceso desde tu teléfono:
                    </p>
                    <a href="/login?returnTo=/pase/${v.id_visita}" class="btn-primary" style="display: block; text-decoration: none;">
                        Iniciar Sesión como Guardia / Admin
                    </a>
                </div>
            `;
        } else if (esPersonalCaseta) {
            let botonesCaseta = '';
            if (esPendiente) {
                botonesCaseta = `
                    <button id="btn-autorizar-qr" onclick="operarPase('autorizar')" class="btn-primary" style="background-color: var(--verde-ok); font-size: 1rem; padding: 0.85rem;">
                        Autorizar Entrada en Caseta
                    </button>
                `;
            } else if (esActiva) {
                botonesCaseta = `
                    <button id="btn-salida-qr" onclick="operarPase('salida')" class="btn-primary" style="background-color: var(--rojo-techo); font-size: 1rem; padding: 0.85rem;">
                        Registrar Salida del Visitante
                    </button>
                `;
            } else {
                botonesCaseta = `
                    <p style="text-align: center; font-weight: 700; color: #555;">Esta visita ya concluyó su ciclo.</p>
                `;
            }

            panelAccionMovil = `
                <div style="margin-top: 1.3rem; border-top: 1px dashed #D6CBBF; padding-top: 1rem;">
                    <div style="font-size: 0.8rem; color: #6B4E46; margin-bottom: 0.6rem; text-align: center;">
                        Sesión activa: <strong>${req.session.nombreUsuario}</strong> (${rol.toUpperCase()})
                    </div>
                    <div id="msg-qr" style="display:none; padding: 0.7rem; border-radius: 6px; margin-bottom: 0.8rem; font-weight: 600; text-align: center;"></div>
                    ${botonesCaseta}
                    <a href="/" class="btn-secondary" style="display: block; text-align: center; text-decoration: none; margin-top: 0.7rem;">
                        Ir al Panel Completo
                    </a>
                </div>
            `;
        } else {
            panelAccionMovil = `
                <div style="margin-top: 1rem; text-align: center;">
                    <span style="font-size: 0.82rem; color: #6B4E46;">
                        Sesión: <strong>${req.session.nombreUsuario}</strong> (${rol.toUpperCase()}) • Solo lectura
                    </span>
                </div>
            `;
        }

        res.send(`
        <!DOCTYPE html>
        <html lang="es">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Pase Digital #${v.id_visita} - Priv. Jardín de las Flores</title>
            <link rel="stylesheet" href="/style.css">
        </head>
        <body>
            <header class="navbar">
                <div class="logo-container">
                    <svg width="48" height="48" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M15 45L50 20L85 45" stroke="#D9534F" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
                        <rect x="25" y="45" width="50" height="40" rx="4" fill="#F7F3E8" stroke="#6B4E46" stroke-width="5"/>
                        <rect x="42" y="55" width="16" height="16" fill="#B39997" stroke="#6B4E46" stroke-width="3"/>
                    </svg>
                    <div>
                        <h1>Priv. Jardin de las Flores</h1>
                        <span>Verificación Oficial de Pase en Caseta</span>
                    </div>
                </div>
            </header>

            <main class="auth-container">
                <section class="card auth-card" style="border-top-color: ${colorBorde}; max-width: 460px;">
                    <div style="text-align: center; margin-bottom: 1rem;">
                        <span class="status ${claseInsignia}" style="font-size: 0.9rem; padding: 6px 14px;">
                            ${textoInsignia}
                        </span>
                        <h2 style="margin-top: 0.8rem; border-bottom: none; margin-bottom: 0;">Folio de Acceso #${v.id_visita}</h2>
                    </div>

                    <div class="pase-visita" style="margin-top: 0.5rem;">
                        <p><strong>Visitante:</strong> ${v.nombre_visitante}</p>
                        <p><strong>Casa Destino:</strong> Casa ${v.numero_casa_destino} (${v.nombre_propietario || 'Residente'})</p>
                        <p><strong>Placas / Vehículo:</strong> <span class="badge-placa">${v.placas}</span></p>
                        <p><strong>Motivo de Visita:</strong> ${v.motivo}</p>
                        <p><strong>Registro / Entrada:</strong> ${fechaEntrada}</p>
                        <p><strong>Salida:</strong> ${fechaSalida}</p>
                        ${bloqueIneHTML}
                    </div>

                    ${panelAccionMovil}
                </section>
            </main>

            <script>
                async function operarPase(accion) {
                    const msg = document.getElementById('msg-qr');
                    const res = await fetch('/api/visitas/${v.id_visita}/' + accion, { method: 'PUT' });
                    const data = await res.json();
                    msg.style.display = 'block';
                    if (!res.ok) {
                        msg.style.backgroundColor = '#FDECEA';
                        msg.style.color = '#B71C1C';
                        msg.textContent = data.error || 'No se pudo completar la operación.';
                    } else {
                        msg.style.backgroundColor = '#E8F5E9';
                        msg.style.color = '#1B5E20';
                        msg.textContent = data.mensaje;
                        setTimeout(() => window.location.reload(), 1000);
                    }
                }

                function subirIneMovil(event) {
                    const file = event.target.files[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        const img = new Image();
                        img.onload = async () => {
                            const canvas = document.createElement('canvas');
                            const maxAncho = 640;
                            const escala = Math.min(1, maxAncho / img.width);
                            canvas.width = img.width * escala;
                            canvas.height = img.height * escala;
                            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                            const base64 = canvas.toDataURL('image/jpeg', 0.75);

                            const res = await fetch('/api/visitas/${v.id_visita}/ine', {
                                method: 'PUT',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ foto_ine: base64 })
                            });
                            if (res.ok) {
                                window.location.reload();
                            } else {
                                alert('No se pudo guardar la foto de la INE.');
                            }
                        };
                        img.src = e.target.result;
                    };
                    reader.readAsDataURL(file);
                }
            </script>
        </body>
        </html>
        `);
    } catch (error) {
        res.status(500).send(pantallaError('Error de verificación', 'No se pudo consultar el pase en la base de datos.', '/login'));
    }
});

// Registro de usuarios con código de acceso
app.post('/registrar', async (req, res, next) => {
    const { nombre_usuario, password, codigo_acceso } = req.body;
    const nombre = typeof nombre_usuario === 'string' ? nombre_usuario.trim() : '';
    const codigo = typeof codigo_acceso === 'string' ? codigo_acceso.trim() : '';

    if (!nombre || nombre.length > 50 || typeof password !== 'string' ||
        password.length < 8 || Buffer.byteLength(password, 'utf8') > 72 || !codigo) {
        return res.status(400).send(
            pantallaError(
                'Datos inválidos',
                'Asegúrate de escribir un usuario válido, una contraseña de al menos 8 caracteres y un código de registro.',
                '/registro'
            )
        );
    }

    try {
        const [codigos] = await pool.query('SELECT tipo_usuario FROM codigos_acceso WHERE codigo = ?', [codigo]);
        if (codigos.length === 0) {
            return res.status(400).send(
                pantallaError(
                    'Código incorrecto',
                    'El código de registro ingresado no es válido o no existe. Solicítalo a la administración.',
                    '/registro'
                )
            );
        }

        const rol = codigos[0].tipo_usuario;
        const hash = await bcrypt.hash(password, 10);

        await pool.query(
            'INSERT INTO usuarios (nombre_usuario, password_hash, tipo_usuario) VALUES (?, ?, ?)',
            [nombre, hash, rol]
        );
        res.redirect('/login');
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).send(
                pantallaError(
                    'Usuario no disponible',
                    `El nombre de usuario "${nombre}" ya está registrado. Elige otro nombre diferente.`,
                    '/registro'
                )
            );
        }
        next(err);
    }
});

// Inicio de sesión (con redirección inteligente si venía de escanear un QR)
app.post('/login', async (req, res, next) => {
    const { nombre_usuario, password } = req.body;
    const nombre = typeof nombre_usuario === 'string' ? nombre_usuario.trim() : '';

    if (!nombre || typeof password !== 'string' || !password) {
        return res.status(400).send(
            pantallaError(
                'Campos incompletos',
                'Por favor ingresa tu nombre de usuario y tu contraseña para continuar.',
                '/login'
            )
        );
    }

    try {
        const [results] = await pool.query(
            'SELECT id, nombre_usuario, password_hash, tipo_usuario FROM usuarios WHERE nombre_usuario = ?',
            [nombre]
        );
        const usuario = results[0];

        if (!usuario || !(await bcrypt.compare(password, usuario.password_hash))) {
            return res.status(401).send(
                pantallaError(
                    'Acceso denegado',
                    'El usuario o la contraseña son incorrectos. Verifica tus datos e inténtalo nuevamente.',
                    '/login'
                )
            );
        }

        const destinoDespuesLogin = req.session.returnTo || '/';

        req.session.regenerate(err => {
            if (err) return next(err);
            req.session.userId = usuario.id;
            req.session.nombreUsuario = usuario.nombre_usuario;
            req.session.tipoUsuario = usuario.tipo_usuario;
            req.session.save(err => {
                if (err) return next(err);
                res.redirect(destinoDespuesLogin);
            });
        });
    } catch (error) {
        next(error);
    }
});

// ================= MIDDLEWARES DE SEGURIDAD =================
function requireLogin(req, res, next) {
    if (!req.session.userId) {
        if (req.path.startsWith('/api/')) {
            return res.status(401).json({ error: 'Sesión expirada. Inicia sesión nuevamente.' });
        }
        return res.redirect('/login');
    }
    next();
}

function requireRole(...rolesPermitidos) {
    return (req, res, next) => {
        if (!req.session.userId) return res.status(401).json({ error: 'No autenticado.' });
        if (!rolesPermitidos.includes(req.session.tipoUsuario)) {
            return res.status(403).json({ 
                error: `Acceso denegado (403): Tu rol "${req.session.tipoUsuario}" no tiene permiso para realizar esta acción.` 
            });
        }
        next();
    };
}

app.use(requireLogin);
app.use(express.static(path.join(__dirname, 'public')));

// ================= RUTAS PROTEGIDAS =================
app.get('/api/sesion-actual', (req, res) => {
    const interfaces = os.networkInterfaces();
    let ipLocal = 'localhost';
    for (const nombre of Object.keys(interfaces)) {
        for (const iface of interfaces[nombre]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                ipLocal = iface.address;
                break;
            }
        }
    }
    res.json({
        nombre_usuario: req.session.nombreUsuario,
        tipo_usuario: req.session.tipoUsuario,
        ip_local: ipLocal
    });
});

// Consultar la visita activa o pendiente del usuario visitante actual
app.get('/api/mi-visita', requireRole('visitante'), async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT * FROM visitas WHERE usuario_id = ? AND estado IN ('Pendiente', 'En curso') ORDER BY fecha_entrada DESC LIMIT 1",
            [req.session.userId]
        );
        res.json(rows.length > 0 ? rows[0] : null);
    } catch (error) {
        res.status(500).json({ error: 'Error al consultar tu visita programada.' });
    }
});

// Actualizar la visita activa o pendiente del propio visitante (sin permitir cambiar su nombre)
app.put('/api/mi-visita', requireRole('visitante'), async (req, res) => {
    const { placas, numero_casa_destino, motivo } = req.body;
    if (!placas || !numero_casa_destino || !motivo) {
        return res.status(400).json({ error: 'Placas, casa destino y motivo son obligatorios.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [visitas] = await connection.query(
            "SELECT * FROM visitas WHERE usuario_id = ? AND estado IN ('Pendiente', 'En curso') LIMIT 1 FOR UPDATE",
            [req.session.userId]
        );
        if (visitas.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'No tienes una visita activa para modificar.' });
        }

        const visitaActual = visitas[0];

        const [casas] = await connection.query(
            'SELECT * FROM residentes WHERE numero_casa = ?',
            [numero_casa_destino]
        );
        if (casas.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: `La casa "${numero_casa_destino}" no existe.` });
        }

        if (placas !== 'PEATON' && placas !== 'PEATÓN') {
            const [otraActiva] = await connection.query(
                "SELECT * FROM visitas WHERE placas = ? AND estado IN ('Pendiente', 'En curso') AND id_visita != ?",
                [placas, visitaActual.id_visita]
            );
            if (otraActiva.length > 0) {
                await connection.rollback();
                return res.status(400).json({ error: `El vehículo ${placas} ya tiene otro ingreso activo o pendiente.` });
            }
        }

        await connection.query(
            'UPDATE visitas SET placas = ?, numero_casa_destino = ?, motivo = ?, fecha_entrada = NOW() WHERE id_visita = ?',
            [placas, numero_casa_destino, motivo, visitaActual.id_visita]
        );

        await connection.query(
            'INSERT INTO bitacora_auditoria (accion, detalle, usuario_responsable) VALUES (?, ?, ?)',
            ['MODIFICACION_CITA', `Visitante: ${visitaActual.nombre_visitante} | Nuevas placas: ${placas} | Casa: ${numero_casa_destino}`, req.session.nombreUsuario]
        );

        await connection.commit();
        res.json({ mensaje: 'Los datos de tu visita se actualizaron correctamente.' });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ error: 'Error al actualizar los datos de tu visita.' });
    } finally {
        connection.release();
    }
});

// VISITAS: Consulta general (incluye foto_ine)
app.get('/api/visitas', requireRole('admin', 'guardia', 'residente'), async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM visitas ORDER BY estado ASC, fecha_entrada DESC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al consultar visitas.' });
    }
});

// VISITAS: Registro con TRANSACCIÓN SQL (Si es visitante, fuerza su nombre_usuario de sesión)
app.post('/api/visitas', requireRole('admin', 'guardia', 'visitante'), async (req, res) => {
    const { placas, numero_casa_destino, motivo, foto_ine } = req.body;
    const nombre_visitante = req.session.tipoUsuario === 'visitante'
        ? req.session.nombreUsuario
        : (req.body.nombre_visitante || '').trim();

    if (!nombre_visitante || !placas || !numero_casa_destino) {
        return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        if (req.session.tipoUsuario === 'visitante') {
            const [visitaActiva] = await connection.query(
                "SELECT * FROM visitas WHERE usuario_id = ? AND estado IN ('Pendiente', 'En curso') FOR UPDATE",
                [req.session.userId]
            );
            if (visitaActiva.length > 0) {
                await connection.rollback();
                return res.status(400).json({
                    error: 'Ya tienes una visita programada o en curso. No puedes registrar otra hasta que marquen tu salida.'
                });
            }
        }

        const [casas] = await connection.query('SELECT * FROM residentes WHERE numero_casa = ?', [numero_casa_destino]);
        if (casas.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: `Acceso denegado: La casa "${numero_casa_destino}" no existe.` });
        }

        if (placas !== 'PEATON' && placas !== 'PEATÓN') {
            const [activa] = await connection.query(
                "SELECT * FROM visitas WHERE placas = ? AND estado IN ('Pendiente', 'En curso')",
                [placas]
            );
            if (activa.length > 0) {
                await connection.rollback();
                return res.status(400).json({ error: `Error: El vehículo ${placas} ya tiene una visita activa o pendiente.` });
            }
        }

        const usuarioId = req.session.tipoUsuario === 'visitante' ? req.session.userId : null;
        const estadoInicial = req.session.tipoUsuario === 'visitante' ? 'Pendiente' : 'En curso';
        const ineGuardar = (req.session.tipoUsuario !== 'visitante' && foto_ine) ? foto_ine : null;

        await connection.query(
            'INSERT INTO visitas (nombre_visitante, placas, motivo, foto_ine, numero_casa_destino, usuario_id, estado) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [nombre_visitante, placas, motivo, ineGuardar, numero_casa_destino, usuarioId, estadoInicial]
        );

        await connection.query(
            'INSERT INTO bitacora_auditoria (accion, detalle, usuario_responsable) VALUES (?, ?, ?)',
            [
                estadoInicial === 'Pendiente' ? 'PREREGISTRO_VISITA' : 'ENTRADA_VISITA',
                `Estado: ${estadoInicial} | Visitante: ${nombre_visitante} | Placas: ${placas} | Casa: ${numero_casa_destino}${ineGuardar ? ' | Con INE' : ''}`,
                req.session.nombreUsuario
            ]
        );

        await connection.commit();

        const mensajeExito = req.session.tipoUsuario === 'visitante'
            ? `¡Visita registrada como Pendiente para la Casa ${numero_casa_destino}! Muestra tu QR al guardia en caseta para autorizar tu entrada.`
            : `Entrada autorizada para ${nombre_visitante} hacia Casa ${numero_casa_destino}.`;

        res.status(201).json({ mensaje: mensajeExito });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ error: 'Error en la transacción al registrar la visita.' });
    } finally {
        connection.release();
    }
});

// Adjuntar o actualizar foto de INE de una visita (Solo Admin y Guardia)
app.put('/api/visitas/:id/ine', requireRole('admin', 'guardia'), async (req, res) => {
    const { id } = req.params;
    const { foto_ine } = req.body;
    if (!foto_ine) {
        return res.status(400).json({ error: 'No se recibió ninguna captura de INE.' });
    }
    try {
        const [visita] = await pool.query('SELECT nombre_visitante FROM visitas WHERE id_visita = ?', [id]);
        if (visita.length === 0) {
            return res.status(404).json({ error: 'Visita no encontrada.' });
        }
        await pool.query('UPDATE visitas SET foto_ine = ? WHERE id_visita = ?', [foto_ine, id]);
        await pool.query(
            'INSERT INTO bitacora_auditoria (accion, detalle, usuario_responsable) VALUES (?, ?, ?)',
            ['CAPTURA_INE', `INE escaneada para visitante ${visita[0].nombre_visitante} (Folio #${id})`, req.session.nombreUsuario]
        );
        res.json({ mensaje: 'Identificación INE vinculada correctamente a la visita.' });
    } catch (error) {
        res.status(500).json({ error: 'Error al guardar la captura de INE.' });
    }
});

// Autorizar entrada de una visita Pendiente (Solo Admin y Guardia)
app.put('/api/visitas/:id/autorizar', requireRole('admin', 'guardia'), async (req, res) => {
    const { id } = req.params;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        const [visita] = await connection.query('SELECT * FROM visitas WHERE id_visita = ? FOR UPDATE', [id]);
        if (visita.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Visita no encontrada.' });
        }
        if (visita[0].estado !== 'Pendiente') {
            await connection.rollback();
            return res.status(400).json({ error: 'Solo se pueden autorizar visitas que estén en estado Pendiente.' });
        }

        await connection.query(
            'UPDATE visitas SET estado = "En curso", fecha_entrada = NOW() WHERE id_visita = ?',
            [id]
        );

        await connection.query(
            'INSERT INTO bitacora_auditoria (accion, detalle, usuario_responsable) VALUES (?, ?, ?)',
            ['AUTORIZAR_ENTRADA', `Entrada autorizada en caseta para ${visita[0].nombre_visitante} | Casa: ${visita[0].numero_casa_destino}`, req.session.nombreUsuario]
        );

        await connection.commit();
        res.json({ mensaje: `Entrada autorizada para ${visita[0].nombre_visitante}. La visita ahora está En curso.` });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ error: 'Error al autorizar la entrada en caseta.' });
    } finally {
        connection.release();
    }
});

app.put('/api/visitas/:id/salida', requireRole('admin', 'guardia'), async (req, res) => {
    const { id } = req.params;
    try {
        const [visita] = await pool.query('SELECT * FROM visitas WHERE id_visita = ?', [id]);
        if (visita.length === 0 || visita[0].estado === 'Finalizada') {
            return res.status(400).json({ error: 'Esta visita ya registró su salida.' });
        }
        await pool.query('UPDATE visitas SET estado = "Finalizada", fecha_salida = NOW() WHERE id_visita = ?', [id]);
        res.json({ mensaje: `Salida registrada para ${visita[0].nombre_visitante}.` });
    } catch (error) {
        res.status(500).json({ error: 'Error al registrar salida.' });
    }
});

app.delete('/api/visitas/:id', requireRole('admin', 'guardia'), async (req, res) => {
    const { id } = req.params;
    try {
        const [visita] = await pool.query('SELECT * FROM visitas WHERE id_visita = ?', [id]);
        if (visita.length === 0) {
            return res.status(404).json({ error: 'El registro de visita no existe.' });
        }
        await pool.query('DELETE FROM visitas WHERE id_visita = ?', [id]);
        res.json({ mensaje: `Registro de visita de "${visita[0].nombre_visitante}" eliminado.` });
    } catch (error) {
        res.status(500).json({ error: 'Error al eliminar el registro de visita.' });
    }
});

// RESIDENTES
app.get('/api/residentes', requireRole('admin', 'guardia'), async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT * FROM residentes ORDER BY numero_casa ASC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: 'Error al consultar residentes.' });
    }
});

app.post('/api/residentes', requireRole('admin'), async (req, res) => {
    const { numero_casa, nombre_propietario, telefono, estado_cuota, monto_adeudo } = req.body;
    if (!numero_casa || !nombre_propietario || !telefono) {
        return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
    }
    const deuda = estado_cuota === 'Adeudo' ? (parseFloat(monto_adeudo) || 650.00) : 0.00;
    try {
        const [existente] = await pool.query('SELECT * FROM residentes WHERE numero_casa = ?', [numero_casa]);
        if (existente.length > 0) {
            return res.status(400).json({ error: `La casa "${numero_casa}" ya está registrada.` });
        }
        await pool.query(
            'INSERT INTO residentes (numero_casa, nombre_propietario, telefono, estado_cuota, monto_adeudo) VALUES (?, ?, ?, ?, ?)',
            [numero_casa, nombre_propietario, telefono, estado_cuota || 'Al corriente', deuda]
        );
        res.status(201).json({ mensaje: `Residente ${nombre_propietario} (Casa ${numero_casa}) registrado.` });
    } catch (error) {
        res.status(500).json({ error: 'Error interno al registrar residente.' });
    }
});

// Actualizar cuota con TRANSACCIÓN SQL (actualiza residente + guarda auditoría)
app.put('/api/residentes/:id/cuota', requireRole('admin', 'guardia'), async (req, res) => {
    const { id } = req.params;
    const { nuevo_estado } = req.body;
    if (nuevo_estado !== 'Al corriente' && nuevo_estado !== 'Adeudo') {
        return res.status(400).json({ error: 'Estado no válido.' });
    }
    const nuevoMonto = nuevo_estado === 'Adeudo' ? 650.00 : 0.00;
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [residente] = await connection.query('SELECT * FROM residentes WHERE id_residente = ?', [id]);
        if (residente.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Residente no encontrado.' });
        }
        await connection.query(
            'UPDATE residentes SET estado_cuota = ?, monto_adeudo = ? WHERE id_residente = ?',
            [nuevo_estado, nuevoMonto, id]
        );
        await connection.query(
            'INSERT INTO bitacora_auditoria (accion, detalle, usuario_responsable) VALUES (?, ?, ?)',
            ['CAMBIO_CUOTA', `Casa ${residente[0].numero_casa} -> ${nuevo_estado} ($${nuevoMonto})`, req.session.nombreUsuario]
        );
        await connection.commit();
        res.json({ mensaje: `Estado actualizado a "${nuevo_estado}".` });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ error: 'Error al actualizar cuota.' });
    } finally {
        connection.release();
    }
});

app.delete('/api/residentes/:id', requireRole('admin'), async (req, res) => {
    const { id } = req.params;
    try {
        const [residente] = await pool.query('SELECT * FROM residentes WHERE id_residente = ?', [id]);
        if (residente.length === 0) {
            return res.status(404).json({ error: 'El residente no existe.' });
        }
        await pool.query('DELETE FROM residentes WHERE id_residente = ?', [id]);
        res.json({ mensaje: `Residente de la Casa ${residente[0].numero_casa} eliminado.` });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            return res.status(400).json({ 
                error: 'No se puede eliminar esta casa porque tiene visitas registradas en la bitácora.' 
            });
        }
        res.status(500).json({ error: 'Error al eliminar residente.' });
    }
});

// ================= CONSULTAS AVANZADAS (AGREGACIONES, SUBCONSULTA, VISTA) =================
app.get('/api/reportes/estadisticas', requireRole('admin', 'guardia'), async (req, res) => {
    try {
        const [[totalesVisitas]] = await pool.query(`
            SELECT 
                COUNT(*) AS total_visitas,
                SUM(CASE WHEN estado = 'En curso' THEN 1 ELSE 0 END) AS visitas_activas
            FROM visitas
        `);

        const [[totalesCuotas]] = await pool.query(`
            SELECT 
                COUNT(*) AS total_casas,
                SUM(monto_adeudo) AS suma_adeudos,
                AVG(monto_adeudo) AS promedio_adeudo
            FROM residentes
        `);

        const [resumenVista] = await pool.query('SELECT * FROM vista_resumen_casas ORDER BY total_visitas DESC');

        const [casasDestacadas] = await pool.query(`
            SELECT numero_casa_destino, COUNT(*) AS visitas_recibidas
            FROM visitas
            GROUP BY numero_casa_destino
            HAVING COUNT(*) >= (
                SELECT AVG(conteo) FROM (
                    SELECT COUNT(*) AS conteo FROM visitas GROUP BY numero_casa_destino
                ) AS subtabla
            )
            ORDER BY visitas_recibidas DESC
        `);

        const [auditoria] = await pool.query('SELECT * FROM bitacora_auditoria ORDER BY fecha_registro DESC LIMIT 10');

        res.json({
            totalesVisitas,
            totalesCuotas,
            resumenVista,
            casasDestacadas,
            auditoria
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error al generar reportes estadísticos.' });
    }
});

// ================= MANEJO DE ARCHIVOS (PDF Y EXCEL EN SERVIDOR Y BD) =================
app.get('/api/documentos', requireRole('admin', 'guardia', 'residente'), async (req, res) => {
    try {
        const [docs] = await pool.query(
            'SELECT id_documento, titulo, nombre_archivo, tipo_archivo, subido_por, fecha_subida FROM documentos_privada ORDER BY fecha_subida DESC'
        );
        res.json(docs);
    } catch (error) {
        res.status(500).json({ error: 'Error al consultar documentos.' });
    }
});

app.post('/api/documentos', requireRole('admin', 'guardia'), (req, res) => {
    upload.single('archivo')(req, res, async (err) => {
        if (err) {
            return res.status(400).json({ error: err.message });
        }
        if (!req.file) {
            return res.status(400).json({ error: 'Debes seleccionar un archivo PDF o Excel.' });
        }

        const titulo = (req.body.titulo || req.file.originalname).trim();
        const ext = path.extname(req.file.originalname).toLowerCase();
        const tipoArchivo = ext === '.pdf' ? 'PDF' : 'EXCEL';
        const rutaRelativa = `/uploads/${req.file.filename}`;

        try {
            const bufferArchivo = fs.readFileSync(req.file.path);

            await pool.query(
                `INSERT INTO documentos_privada 
                (titulo, nombre_archivo, tipo_archivo, mime_type, ruta_servidor, archivo_blob, subido_por) 
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [titulo, req.file.originalname, tipoArchivo, req.file.mimetype, rutaRelativa, bufferArchivo, req.session.nombreUsuario]
            );

            res.status(201).json({ mensaje: `Archivo ${tipoArchivo} "${titulo}" guardado en el servidor y en la base de datos.` });
        } catch (dbErr) {
            console.error(dbErr);
            res.status(500).json({ error: 'Error al guardar el archivo en la base de datos.' });
        }
    });
});

app.get('/api/documentos/:id/descargar', requireRole('admin', 'guardia', 'residente'), async (req, res) => {
    const { id } = req.params;
    try {
        const [rows] = await pool.query(
            'SELECT nombre_archivo, mime_type, archivo_blob FROM documentos_privada WHERE id_documento = ?',
            [id]
        );
        if (rows.length === 0) {
            return res.status(404).send(pantallaError('Archivo no encontrado', 'El documento solicitado no existe.', '/'));
        }
        const doc = rows[0];
        res.setHeader('Content-Type', doc.mime_type);
        res.setHeader('Content-Disposition', `attachment; filename="${doc.nombre_archivo}"`);
        res.send(doc.archivo_blob);
    } catch (error) {
        res.status(500).send(pantallaError('Error de descarga', 'No se pudo descargar el documento.', '/'));
    }
});

// Cerrar sesión
app.post('/logout', (req, res, next) => {
    req.session.destroy(err => {
        if (err) return next(err);
        res.clearCookie('connect.sid', { path: '/' });
        res.redirect('/login');
    });
});

app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send(
        pantallaError(
            'Error en el servidor',
            'Ocurrió un problema inesperado al procesar tu solicitud.',
            '/'
        )
    );
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Servidor corriendo con nodemon en http://localhost:${PORT}`);
});