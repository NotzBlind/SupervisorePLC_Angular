# Frontend Angular - Supervisore PLC

Questa versione è una ricostruzione più pulita del frontend, mantenendo il backend FastAPI del progetto originale.

## Obiettivi di questa build
- login funzionante con le API esistenti
- pagina **Configurazione PLC** rifatta senza editor JSON
- **Live dentro Configurazione PLC** con tabella stile vecchia versione
- Home con gauge / stato linea
- backend invariato

## Avvio consigliato
Apri **due terminali separati**.

### 1. Backend
Dalla root del progetto:

```powershell
$env:SUPERVISORE_AUTH_SECRET="inserisci-un-secret-lungo-e-casuale"
uvicorn app:app
```

Se `auth.enabled` e` true, il backend richiede la variabile d'ambiente `SUPERVISORE_AUTH_SECRET`.
Il secret JWT non viene piu` salvato in `config.json`.

Per i test del frontend è meglio **non usare `--reload`** se la cartella `frontend-angular` è dentro lo stesso progetto, altrimenti Uvicorn può riavviarsi osservando `node_modules`.

### 2. Frontend Angular

```powershell
cd frontend-angular
npm install
ng serve
```

Apri:

```text
http://localhost:4200
```

Il proxy Angular inoltra le chiamate verso il backend locale su porta 8000.

## Struttura principale
- `src/app/app.component.ts` layout principale + popup login
- `src/app/pages/home-page.component.ts` dashboard con gauge
- `src/app/pages/config-page.component.ts` configurazione PLC + live tabellare
- `src/app/pages/machines-page.component.ts` gestione macchine
- `src/app/pages/users-page.component.ts` utenti e ruoli
- `src/app/pages/logs-page.component.ts` log
- `src/app/pages/preventive-page.component.ts` preventiva
- `src/app/pages/shifts-page.component.ts` turni

## Note
Questa build privilegia prima di tutto la stabilità della struttura e l'allineamento con le API reali del backend.
