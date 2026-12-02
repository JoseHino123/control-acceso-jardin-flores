# 🏡 Sistema de Control de Acceso Residencial — Privada Jardín de las Flores

Aplicación web full-stack para la gestión integral de accesos vehiculares y peatonales, directorio de residentes, control de cuotas de mantenimiento, repositorio documental y auditoría transaccional en caseta de vigilancia.

## 🚀 Tecnologías Utilizadas
- **Backend:** Node.js, Express.js, Express-Session, Multer
- **Base de Datos:** MySQL (`mysql2/promise`) con Transacciones ACID, Vistas, Subconsultas y `LONGBLOB`
- **Seguridad:** Encriptación de contraseñas con `bcrypt`, control de acceso basado en roles (RBAC) y usuario de BD con privilegios limitados
- **Frontend:** HTML5, CSS3 responsivo, JavaScript (ES6+), Chart.js y captura multimedia (`getUserMedia` / cámara nativa)

## 👥 Roles del Sistema
1. **Administrador (`admin`):** Control total de visitas, escaneo de INE, alta/baja de residentes, gestión de cuotas, reportes estadísticos y subida de documentos.
2. **Guardia de Caseta (`guardia`):** Autorización de entradas (`Pendiente` → `En curso`), registro de salidas, escaneo de INE vía cámara/QR y consulta de cuotas.
3. **Residente (`residente`):** Consulta en tiempo real de bitácora de visitas y descarga de reglamentos/estados de cuenta en PDF y Excel.
4. **Visitante (`visitante`):** Pre-registro de cita desde móvil o web con nombre bloqueado al usuario de sesión y generación de **Pase Digital QR**.

## ⚙️ Instalación y Ejecución Local
1. Clonar el repositorio:
   ```bash
   git clone [https://github.com/TU_USUARIO/privada-jardin-flores.git](https://github.com/TU_USUARIO/privada-jardin-flores.git)
   cd privada-jardin-flores