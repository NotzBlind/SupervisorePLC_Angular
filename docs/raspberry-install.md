# Installazione Supervisore su Raspberry Pi OS

## Obiettivo

Questa guida serve per installare e avviare il supervisore su Raspberry Pi 5 con Raspberry Pi OS, usando:

- Python virtual environment per il backend
- build Angular statica per il frontend
- variabile di ambiente protetta per il secret auth
- servizio systemd per avvio automatico

## Prerequisiti

- Raspberry Pi OS gia' installato
- progetto gia' copiato o clonato sul Raspberry
- utente Linux usato per eseguire il supervisore
- rete funzionante

Percorso esempio progetto:

/home/sup/Supervisore/SupervisorePLC_Angular

## 1. Installare i pacchetti di sistema

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip nodejs npm git
```

Controlli:

```bash
python3 --version
node --version
npm --version
```

## 2. Entrare nella cartella del progetto

```bash
cd /home/sup/Supervisore/SupervisorePLC_Angular
```

## 3. Creare il virtual environment Python

Da eseguire nella root del progetto:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

## 4. Installare le dipendenze Python

Con ambiente virtuale attivo:

```bash
pip install --upgrade pip
pip install -r requirements.txt
```

## 5. Installare le dipendenze Angular

Entrare nel frontend:

```bash
cd frontend-angular
npm install
```

Nota:

- non usare sudo dentro il progetto
- non usare sudo npm install
- non usare ng serve sul Raspberry per la produzione

## 6. Fare la build del frontend

Sempre dentro frontend-angular:

```bash
npm run build
```

Poi tornare nella root:

```bash
cd ..
```

## 7. Configurare il secret di autenticazione

Il supervisore richiede la variabile:

SUPERVISORE_AUTH_SECRET

### Soluzione consigliata su Linux

Usare un file dedicato fuori dal progetto:

```bash
sudo nano /etc/supervisore-plc.env
```

Inserire:

```bash
SUPERVISORE_AUTH_SECRET=5e7c9f1a8d3b4c6e2f9a1b7d4c8e6f3a9d2b7c1e4f8a6d3c5b9e2f1a7c4d8e6
```

Proteggere il file:

```bash
sudo chown root:root /etc/supervisore-plc.env
sudo chmod 600 /etc/supervisore-plc.env
```

## 8. Avvio manuale di test

Con virtual environment attivo:

```bash
cd /home/sup/Supervisore/SupervisorePLC_Angular
source .venv/bin/activate
SUPERVISORE_AUTH_SECRET=5e7c9f1a8d3b4c6e2f9a1b7d4c8e6f3a9d2b7c1e4f8a6d3c5b9e2f1a7c4d8e6 uvicorn app:app --host 0.0.0.0 --port 8000
```

Per trovare l'IP:

```bash
hostname -I
```

Poi aprire dal browser:

http://IP_DEL_RASPBERRY:8000

## 9. Creare il servizio systemd

Creare il file:

```bash
sudo nano /etc/systemd/system/supervisore.service
```

Contenuto:

```ini
[Unit]
Description=Supervisore PLC
After=network.target

[Service]
User=sup
WorkingDirectory=/home/sup/Supervisore/SupervisorePLC_Angular
EnvironmentFile=/etc/supervisore-plc.env
Environment=PYTHONUNBUFFERED=1
ExecStart=/home/sup/Supervisore/SupervisorePLC_Angular/.venv/bin/uvicorn app:app --host 0.0.0.0 --port 8000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Attenzione:

- verificare che User=sup sia l'utente corretto
- verificare che il percorso del progetto sia corretto

## 10. Attivare il servizio

```bash
sudo systemctl daemon-reload
sudo systemctl start supervisore
sudo systemctl enable supervisore
sudo systemctl status supervisore
```

Per seguire i log:

```bash
journalctl -u supervisore -f
```

## 11. Comandi utili

Riavviare:

```bash
sudo systemctl restart supervisore
```

Fermare:

```bash
sudo systemctl stop supervisore
```

Controllare lo stato:

```bash
sudo systemctl status supervisore
```

## 12. Buone pratiche

- non usare sudo per npm install o npm run build
- non usare ng serve in produzione
- fare backup della cartella data
- usare alimentatore stabile
- meglio SSD o storage affidabile se il sistema resta acceso a lungo
- usare IP statico sul Raspberry

## 13. Problemi comuni

### Errore "Secret autenticazione mancante"

Controllare che il service carichi:

EnvironmentFile=/etc/supervisore-plc.env

e che il file contenga davvero:

SUPERVISORE_AUTH_SECRET=...

### Errore "ng: Permission denied"

Di solito dipende da permessi sbagliati in node_modules.

Pulizia tipica:

```bash
cd frontend-angular
rm -rf node_modules package-lock.json
npm install
npm run build
```

### Il servizio non parte

Controllare:

```bash
sudo systemctl status supervisore
journalctl -u supervisore -f
```

## 14. Struttura consigliata finale

- backend Python/FastAPI nella root progetto
- frontend Angular buildato in frontend-angular/dist
- dati locali in data/
- secret in /etc/supervisore-plc.env
- avvio automatico con systemd
