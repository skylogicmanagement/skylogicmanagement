# Guía rápida: crear usuarios

## Invitación normal

1. Inicia sesión en Sky Logic con una cuenta administradora.
2. Ve a **Configuración → Usuarios → Invitar**.
3. Ingresa nombre, correo, teléfono y rol. Para una cuenta de solo consulta, selecciona **Solo lectura**.
4. La persona abre el correo de invitación y crea su contraseña en Sky Logic.

## Si Supabase muestra `email rate limit exceeded`

1. En Supabase abre **Authentication → Users → Add user → Create user**. No elijas **Invite user**.
2. Ingresa el correo y una contraseña temporal única. Activa **Auto Confirm User** si aparece.
3. En Sky Logic, desde **Configuración → Usuarios → Invitar**, ingresa el mismo correo y asigna el rol. La cuenta existente quedará vinculada a la organización; no se enviará otra invitación.
4. Comparte la contraseña temporal por un canal seguro y distinto. No la publiques ni la reutilices.

## Contraseña olvidada o cuenta existente

En la pantalla de inicio de sesión, escribe el correo y pulsa **Crear o recuperar contraseña**. Supabase enviará un enlace para establecer una contraseña si la cuenta ya existe. Esta opción **no crea usuarios**; para eso usa la invitación normal o el alta manual anterior.

## Recordatorios

- Mantén deshabilitado el registro público.
- En Supabase → **Authentication → URL Configuration**, usa como **Site URL** `https://skylogicmanagement.github.io/skylogicmanagement/` y permite `https://skylogicmanagement.github.io/skylogicmanagement/**` en **Redirect URLs**.
- Los enlaces de invitación y recuperación vencen o se pueden usar una sola vez. Si uno falla, solicita uno nuevo.
- No necesitas ejecutar SQL para las invitaciones normales. El alta del primer administrador sí puede requerir la configuración inicial descrita en `docs/setup.md`.
