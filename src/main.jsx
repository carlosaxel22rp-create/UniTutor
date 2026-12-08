import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AccessibilityMenu from './components/AccessibilityMenu.jsx'

const root = createRoot(document.getElementById('root'))

const missingEnv = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
].filter((key) => !import.meta.env[key])

if (missingEnv.length > 0) {
  // Sin credenciales, Firebase falla al inicializarse y la app queda en blanco.
  // Mostramos instrucciones en lugar de una pantalla vacía.
  root.render(
    <div style={{ maxWidth: 560, margin: '80px auto', padding: '0 16px', fontFamily: 'system-ui, sans-serif', lineHeight: 1.5 }}>
      <h1>Falta configurar Firebase</h1>
      <p>
        No se encontraron estas variables de entorno: <strong>{missingEnv.join(', ')}</strong>.
      </p>
      <ol>
        <li>Copia <code>.env.example</code> a <code>.env</code> en la raíz del proyecto.</li>
        <li>
          Pega los valores de tu app web (Firebase Console &gt; Configuración del proyecto &gt; General &gt; Tus apps).
        </li>
        <li>Detén y vuelve a ejecutar <code>npm run dev</code>.</li>
      </ol>
    </div>
  )
} else {
  // Import dinámico: App (y firebase.js) solo se cargan cuando ya hay credenciales.
  import('./App.jsx').then(({ default: App }) => {
    root.render(
      <StrictMode>
        <App />
        <AccessibilityMenu />
      </StrictMode>
    )
  })
}
