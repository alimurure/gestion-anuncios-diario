const express = require('express');
const { Pool } = require('pg');
const path = require('path');

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ✅ Conexión corregida con tu contraseña real de la VPS
const pool = new Pool({
    user: 'alim',
    host: 'localhost',
    database: 'retos_db',
    password: 'al2008', // Ajustado a tu clave real de Postgres
    port: 5432,
});

// 📌 RUTA PRINCIPAL: DASHBOARD DEL DIARIO
app.get('/', async (req, res) => {
    try {
        const clientesRes = await pool.query('SELECT * FROM clientes ORDER BY id DESC');
        const anunciosRes = await pool.query(`
            SELECT a.*, c.nombre_razon as cliente_nombre 
            FROM anuncios a 
            JOIN clientes c ON a.cliente_id = c.id 
            ORDER BY a.id DESC
        `);
        const erroresRes = await pool.query('SELECT * FROM auditoria_errores ORDER BY fecha_hora DESC');

        res.render('dashboard', {
            clientes: clientesRes.rows,
            anuncios: anunciosRes.rows,
            errores: erroresRes.rows,
            mensaje: req.query.msg || null
        });
    } catch (err) {
        console.error("❌ Error en Home:", err.message);
        res.status(500).send("Error crítico en el servidor del diario.");
    }
});

// 📌 RETO 2 & 3: REGISTRAR CLIENTE (Arreglado para pintar la tabla roja ante duplicados)
app.post('/clientes/nuevo', async (req, res) => {
    const { nombre, documento, telefono, correo, direccion } = req.body;
    try {
        await pool.query('CALL sp_registrar_cliente($1, $2, $3, $4, $5)', [nombre, documento, telefono, correo, direccion]);
        res.redirect('/?msg=Cliente registrado correctamente.');
    } catch (err) {
        console.error("❌ Error Cliente detectado:", err.message);
        
        // ✅ PERSISTENCIA DE AUDITORÍA DE CLIENTES
        try {
            await pool.query(
                'INSERT INTO auditoria_errores (codigo_error, mensaje_error) VALUES ($1, $2)',
                ['ERR_DOC_DUPLICADO', `Rechazado: El documento ${documento} ya existe. Intento para: "${nombre}".`]
            );
        } catch (logErr) {
            console.error("❌ Error al escribir auditoría de cliente:", logErr.message);
        }

        res.redirect('/?msg=Error al registrar cliente: El documento ya se encuentra registrado.');
    }
});

// 📌 RETO 2 & 3: REGISTRAR ANUNCIO (Soportando validación de palabras, fechas y costos)
app.post('/anuncios/nuevo', async (req, res) => {
    const { cliente_id, contenido, costo, fecha_publicacion } = req.body;
    try {
        await pool.query('CALL sp_registrar_anuncio($1, $2, $3, $4)', [parseInt(cliente_id), contenido, parseFloat(costo), fecha_publicacion]);
        res.redirect('/?msg=Anuncio enviado a revisión editorial con éxito.');
    } catch (err) {
        console.error("❌ Error Anuncio detectado:", err.message);
        
        let msgError = 'Error al procesar el anuncio.';
        let codError = 'ERR_SISTEMA';

        // Detectar cuál regla de negocio se rompió en el motor SQL o Trigger
        if (err.message.includes('palabras')) {
            msgError = 'Error: El anuncio excede el límite máximo de 25 palabras.';
            codError = 'ERR_MAX_PALABRAS';
        } else if (err.message.includes('fecha') || err.message.includes('Fecha')) {
            msgError = 'Error: La fecha de publicación no puede ser anterior a la fecha actual.';
            codError = 'ERR_FECHA_INVALIDA';
        } else if (err.message.includes('costo') || err.message.includes('Costo')) {
            // ✅ NUEVA DETECCIÓN: Captura la excepción de costo negativo/cero
            msgError = 'Error: El costo del anuncio debe ser un monto mayor a cero.';
            codError = 'ERR_COSTO_INVALIDO';
        }

        try {
            // ✅ PERSISTENCIA DE AUDITORÍA DE ANUNCIOS
            await pool.query(
                'INSERT INTO auditoria_errores (codigo_error, mensaje_error) VALUES ($1, $2)',
                [codError, `Rechazo en validación: ${msgError} Contenido: "${contenido.substring(0, 40)}..."`]
            );
        } catch (logErr) {
            console.error("❌ Error al escribir en auditoria_errores:", logErr.message);
        }

        res.redirect(`/?msg=${encodeURIComponent(msgError)}`);
    }
});

// 📌 RETO 2 & 3: APROBACIÓN EDITORIAL
app.post('/anuncios/aprobar/:id', async (req, res) => {
    try {
        await pool.query('CALL sp_aprobar_anuncio($1)', [parseInt(req.params.id)]);
        res.redirect('/?msg=Anuncio aprobado y verificado ortográficamente.');
    } catch (err) {
        console.error("❌ Error Aprobación:", err.message);
        res.redirect('/?msg=Error al procesar la aprobación del anuncio.');
    }
});

// 📌 RETO 3: EXPORTAR ANUNCIOS PROGRAMADOS PARA MAÑANA (CSV)
app.get('/exportar/manana', async (req, res) => {
    try {
        const queryText = `
            SELECT a.id, c.nombre_razon, a.contenido, a.palabras, a.costo 
            FROM anuncios a
            JOIN clientes c ON a.cliente_id = c.id
            WHERE a.aprobado = TRUE AND a.fecha_publicacion = CURRENT_DATE + INTERVAL '1 day'
        `;
        const result = await pool.query(queryText);

        let csvContent = "ID,Cliente,Contenido,Palabras,Costo\n";
        result.rows.forEach(row => {
            csvContent += `${row.id},"${row.nombre_razon}","${row.contenido.replace(/"/g, '""')}",${row.palabras},${row.costo}\n`;
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=anuncios_manana.csv');
        res.status(200).send(csvContent);
    } catch (err) {
        console.error("❌ Error Exportación:", err.message);
        res.status(500).send("Error generando el archivo de exportación.");
    }
});

// Configuración del entorno global en tu puerto limpio
const PORT = 3912;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`📰 Sistema de Gestión de Anuncios (Reto 13) activo en el puerto ${PORT}`);
});