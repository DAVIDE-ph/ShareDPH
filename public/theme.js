// applicato prima del disegno, per evitare il lampo del tema sbagliato
document.documentElement.dataset.theme = localStorage.getItem('theme') || 'system';
