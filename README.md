# Sky Logic

Sky Logic es una plataforma para organizar la gestión de operaciones agrícolas
realizadas con drones. Reúne en un solo lugar la información de la flota, el
personal operativo, las fincas y los recursos necesarios para planear y dar
seguimiento al trabajo diario.

## ¿Qué permite hacer?

- **Administrar activos:** consultar y mantener fichas de drones, baterías y
  otros equipos, junto con su ubicación, estado y datos técnicos.
- **Registrar operaciones:** asociar fincas, activos y pilotos a cada salida,
  y dar seguimiento a sus horarios, devoluciones y horas de vuelo.
- **Gestionar mantenimiento:** programar y documentar intervenciones, consultar
  alertas y registrar repuestos utilizados.
- **Controlar inventario:** mantener artículos y existencias por ubicación, y
  registrar sus movimientos.
- **Consultar información:** revisar reportes de vuelos y mantenimiento, además
  del historial de actividad de la plataforma.
- **Administrar el acceso:** gestionar miembros y permisos según el rol
  asignado.

La plataforma también permite consultar el historial de activos y pilotos,
gestionar fincas y leer códigos QR para ingresar números de serie.

## Tecnología

La aplicación está construida con React, TypeScript y Vite. Supabase proporciona
los servicios de autenticación y almacenamiento de datos.

## Desarrollo local

Requisitos: Node.js 22 o superior y npm.

1. Instala las dependencias:

   ```powershell
   npm install
   ```

2. Crea el archivo local de variables de entorno:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Configura en `.env` las variables públicas de conexión a Supabase indicadas
   en `.env.example`.
4. Inicia la aplicación:

   ```powershell
   npm run dev
   ```

Para comprobar la compilación y el estilo del código:

```powershell
npm run build
npm run lint
```
