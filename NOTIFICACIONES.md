# Notificaciones de iPhone Club
Implementación Web Push del catálogo estático. Los dispositivos optan por recibir
promociones desde la tienda; el panel administra los envíos. No usa ni modifica las tablas
del catálogo y no requiere que el cliente tenga una cuenta de Club Coins.

## Activación en Supabase (proyecto wlvfpogzbwbbrgodxmlt)
1. Verificar que la cuenta conectada tenga acceso al proyecto correcto, revisar sus
   tablas existentes y las funciones disponibles.
2. Aplicar `supabase/migrations/20261218000000_club_push.sql` al proyecto. Las tres
   tablas quedan con RLS habilitado y privilegios exclusivamente del servicio.
3. Desplegar `supabase/functions/club-push/index.ts` como Edge Function
   `club-push`, usando el archivo `supabase/config.toml` (verify_jwt=false porque
   permite altas públicas; el código verifica la sesión y el rol catalog_admins
   para **todas** las acciones administrativas). El backend usa las credenciales
   de servicio proporcionadas por Supabase, nunca las publica.
4. Entrar a admin.html con un usuario owner/editor y abrir Notificaciones →
   Activar servicio. Se crean claves VAPID persistentes en la tabla restringida.
5. Abrir la tienda, activar los avisos y conceder el permiso explícito. En iOS
   16.4+ hay que instalar el sitio en pantalla de inicio y abrirlo desde el icono.
6. Volver al administrador desde el mismo origen y dispositivo, redactar un aviso
   y enviar una prueba. El registro de resultados es de aceptación push, no
   confirmación de lectura o visualización. Verificar además la recepción
   con el sitio cerrado, el destino al tocar y la baja de suscripción.
7. Solo tras probar, enviar a todos los dispositivos registrados.

## Alcance actual
- Diseño de vista previa, historial y contador de dispositivos, envío general y de prueba.
- El módulo público permanece oculto mientras el servicio no esté activo.
- El service worker no intercepta ni cachea el catálogo.
- Cada alta requiere permiso del navegador; el usuario puede darse de baja.
- Solo destinos internos permitidos y hosts conocidos de servicios push.
- Difusión máxima inicial: 200 dispositivos por campaña, una por intervalo de
  cinco minutos; si se supera, el sistema bloquea el envío en lugar de omitir
  suscriptores. Para ampliar, implementar procesamiento persistente por lotes.
- Si una campaña queda incompleta, revisar el historial antes de reintentar.
- No hay segmentación por socio ni alertas de Coins automáticas porque no existe
  todavía el registro de socios/ventas del programa.
- Las pruebas locales usan respuestas simuladas. Se requiere desplegar la
  función y probar en dispositivos reales antes de anunciar disponibilidad.
