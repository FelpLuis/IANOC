import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthGate } from './components/AuthGate';
import { NiaTv } from './components/NiaTv';
import { MapaCidadeTv } from './components/MapaCidadeTv';
import './index.css';

// /tv abre a NIA TV (tela de parede com as respostas das perguntas por voz).
const tv = /^\/tv\/?$/.test(window.location.pathname);
// /tv/cubatao abre o mapa da rede inteira da cidade numa só tela (TV de parede).
const mapaCidade = window.location.pathname.match(/^\/tv\/([a-z-]+)\/?$/i)?.[1]?.toLowerCase();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>{(user, logout) => (mapaCidade ? <MapaCidadeTv cidade={mapaCidade} /> : tv ? <NiaTv /> : <App user={user} onLogout={logout} />)}</AuthGate>
  </React.StrictMode>
);
