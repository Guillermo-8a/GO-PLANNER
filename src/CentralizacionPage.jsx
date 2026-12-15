// Vista pública de solo lectura: /centralizacion (se comparte por link, como Team Tracker).
import { Home } from 'lucide-react';
import AppHeader from './components/AppHeader';
import { THEMES } from './App';
import Centralizacion from './modules/pedidos/Centralizacion';

export default function CentralizacionPage() {
  return (
    <div className="min-h-screen animate-fade-in" style={{ background: "radial-gradient(ellipse 60% 50% at 15% 10%, rgba(138,115,173,0.30), transparent 60%), radial-gradient(ellipse 50% 40% at 90% 90%, rgba(224,187,62,0.10), transparent 60%), #16131b" }}>
      <AppHeader t={THEMES.dark} isDark sticky={false} subtitle="Centralización" extraLinks={[{ to: '/', title: 'Inicio', Icon: Home }]}
        assistDescription="Seguimiento de los modelos de Centralización SS27: OC, proveedor, CEDIS, salidas a tienda, dónde se atora y validación de datos. Solo lectura; se actualiza solo cada 6 h." />
      <div className="max-w-7xl mx-auto px-4 py-6"><Centralizacion t={THEMES.dark} isDark /></div>
    </div>
  );
}
