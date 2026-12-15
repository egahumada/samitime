# SamiTime — Etapa 1: Fundación, diseño y acceso

Aplicación web progresiva (PWA) responsive diseñada para la futura coordinación de turnos, calendario y visitas en modo individual y familiar, respaldada por **Supabase** (Auth + PostgreSQL + Row Level Security) y lista para despliegue estático en **Cloudflare Pages**.

## Alcance de la Etapa 1

- **Identidad visual y temas**:
  - Paleta oficial: Verde profundo `#344C43`, Verde salvia `#789B83`, Verde suave `#B8CEB8`, Crema `#F2EEE3`, Blanco `#FFFFFF`.
  - Tema claro predeterminado y tema oscuro seleccionable.
  - Tarjetas redondeadas, navegación sencilla y botones amplios.
  - Espacio reservado en **Inicio** (`#sami-character-slot`) para el futuro personaje Anime de Sami (sin diseño inventado en esta etapa).
- **Navegación**:
  - 4 secciones principales: **Inicio**, **Calendario**, **Visitas**, **Mis turnos**.
  - **Configuración** accesible desde el perfil / menú superior o barra lateral.
  - Estados vacíos en **Calendario**, **Visitas** y **Mis turnos** mientras se desarrollan en etapas posteriores.
- **Autenticación Supabase (`src/services/supabase-auth.js`)**:
  - Inicio de sesión, creación de cuenta en modo individual, cierre de sesión, recuperación de acceso por correo y persistencia segura de sesión.
- **Base de datos y RLS (`supabase/001_etapa1_foundation.sql`)**:
  - Tablas: `profiles`, `households`, `household_members`, `invitations`, `audit_logs`.
  - Aprovisionamiento automático en modo individual (`handle_new_user`) y políticas RLS estrictas por usuario y hogar.
- **PWA**:
  - `manifest.json`, iconos provisionales en `icons/`, `sw.js` e instrucciones de instalación para iPhone, Android y PC.

## Pruebas

```bash
npm run test:unit
npm run test:e2e
```
