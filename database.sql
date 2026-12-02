CREATE DATABASE IF NOT EXISTS fraccionamiento_db;
USE fraccionamiento_db;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS bitacora_auditoria;
DROP TABLE IF EXISTS documentos_privada;
DROP TABLE IF EXISTS visitas;
DROP TABLE IF EXISTS residentes;
DROP TABLE IF EXISTS usuarios;
DROP TABLE IF EXISTS codigos_acceso;
SET FOREIGN_KEY_CHECKS = 1;

-- 1. Tabla de códigos de invitación para registro por rol
CREATE TABLE codigos_acceso (
    codigo VARCHAR(30) PRIMARY KEY,
    tipo_usuario ENUM('admin', 'guardia', 'residente', 'visitante') NOT NULL
);

INSERT INTO codigos_acceso (codigo, tipo_usuario) VALUES
('ADMIN-JARDIN-2026', 'admin'),
('GUARDIA-CASETA-2026', 'guardia'),
('RESIDENTE-CASA-2026', 'residente'),
('VISITA-ACCESO-2026', 'visitante');

-- 2. Tabla de usuarios del sistema (contraseñas encriptadas con bcrypt)
CREATE TABLE usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre_usuario VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    tipo_usuario ENUM('admin', 'guardia', 'residente', 'visitante') NOT NULL,
    fecha_creacion TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. Tabla de residentes y control de cuotas de mantenimiento
CREATE TABLE residentes (
    id_residente INT AUTO_INCREMENT PRIMARY KEY,
    numero_casa VARCHAR(10) NOT NULL UNIQUE,
    nombre_propietario VARCHAR(100) NOT NULL,
    telefono VARCHAR(20) NOT NULL,
    estado_cuota ENUM('Al corriente', 'Adeudo') DEFAULT 'Al corriente',
    monto_adeudo DECIMAL(10,2) DEFAULT 0.00
);

INSERT INTO residentes (numero_casa, nombre_propietario, telefono, estado_cuota, monto_adeudo) VALUES
('101', 'Carlos Mendoza', '6641234567', 'Al corriente', 0.00),
('102', 'Ana Sofía Ruiz', '6649876543', 'Adeudo', 650.00),
('103', 'Roberto Gómez', '6645551122', 'Al corriente', 0.00);

-- 4. Tabla de visitas (ciclo Pendiente -> En curso -> Finalizada + captura INE en LONGTEXT)
CREATE TABLE visitas (
    id_visita INT AUTO_INCREMENT PRIMARY KEY,
    nombre_visitante VARCHAR(100) NOT NULL,
    placas VARCHAR(20) NOT NULL,
    motivo VARCHAR(100) NOT NULL,
    foto_ine LONGTEXT NULL,
    numero_casa_destino VARCHAR(10) NOT NULL,
    usuario_id INT NULL,
    estado ENUM('Pendiente', 'En curso', 'Finalizada') DEFAULT 'En curso',
    fecha_entrada TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    fecha_salida TIMESTAMP NULL,
    FOREIGN KEY (numero_casa_destino) REFERENCES residentes(numero_casa),
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE SET NULL
);

-- 5. Tabla de auditoría transaccional con TIMESTAMP
CREATE TABLE bitacora_auditoria (
    id_auditoria INT AUTO_INCREMENT PRIMARY KEY,
    accion VARCHAR(50) NOT NULL,
    detalle TEXT NOT NULL,
    usuario_responsable VARCHAR(50) NOT NULL,
    fecha_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 6. Tabla de documentos PDF y Excel (almacenamiento en disco y LONGBLOB)
CREATE TABLE documentos_privada (
    id_documento INT AUTO_INCREMENT PRIMARY KEY,
    titulo VARCHAR(120) NOT NULL,
    nombre_archivo VARCHAR(255) NOT NULL,
    tipo_archivo ENUM('PDF', 'EXCEL') NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    ruta_servidor VARCHAR(255) NOT NULL,
    archivo_blob LONGBLOB NOT NULL,
    subido_por VARCHAR(50) NOT NULL,
    fecha_subida TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 7. Vista SQL para consolidar residentes y estadísticas de visitas
CREATE OR REPLACE VIEW vista_resumen_casas AS
SELECT 
    r.numero_casa,
    r.nombre_propietario,
    r.estado_cuota,
    r.monto_adeudo,
    COUNT(v.id_visita) AS total_visitas,
    SUM(CASE WHEN v.estado = 'En curso' THEN 1 ELSE 0 END) AS visitas_activas
FROM residentes r
LEFT JOIN visitas v ON r.numero_casa = v.numero_casa_destino
GROUP BY r.numero_casa, r.nombre_propietario, r.estado_cuota, r.monto_adeudo;

-- 8. Usuario personalizado con privilegios limitados (Principio de menor privilegio)
CREATE USER IF NOT EXISTS 'jardin_app'@'localhost' IDENTIFIED BY 'JardinSegura2026!';
GRANT SELECT, INSERT, UPDATE, DELETE ON fraccionamiento_db.* TO 'jardin_app'@'localhost';
FLUSH PRIVILEGES;