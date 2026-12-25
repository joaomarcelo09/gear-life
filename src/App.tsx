export default function App() {
  return (
    <main className="shell">
      <header>
        <p className="eyebrow">GEAR LIFE</p>
        <h1>Seu espaço automotivo</h1>
        <p className="intro">Acompanhe seus veículos e cuidados em um só lugar.</p>
      </header>
      <section className="empty-state" aria-labelledby="empty-title">
        <p className="eyebrow">COMECE POR AQUI</p>
        <h2 id="empty-title">Nenhum veículo por enquanto</h2>
        <p>Este espaço está sendo preparado para receber seus veículos e informações de manutenção.</p>
      </section>
    </main>
  );
}
