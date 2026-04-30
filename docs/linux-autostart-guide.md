# Guida Linux - Avvio automatico del supervisore

## Obiettivo

Questa guida serve per:

- vedere quali servizi partono automaticamente su Linux
- capire se il supervisore e' avviato da `systemd`
- fermarlo
- disabilitare l'avvio automatico
- riabilitarlo in futuro

Esempi riferiti al servizio:

`supervisore.service`

## 1. Vedere i servizi attivi adesso

Per vedere i servizi attualmente in esecuzione:

```bash
systemctl list-units --type=service --state=running
```

Per cercare solo il supervisore:

```bash
systemctl list-units --type=service --state=running | grep supervisore
```

Se compare una riga come:

```text
supervisore.service loaded active running Supervisore PLC
```

vuol dire che il supervisore sta girando come servizio `systemd`.

## 2. Verificare se parte automaticamente al boot

Per capire se il servizio e' abilitato all'avvio:

```bash
systemctl is-enabled supervisore
```

Possibili risultati:

- `enabled` -> parte automaticamente al boot
- `disabled` -> non parte automaticamente
- `static` -> dipende da altri servizi

Per vedere tutti i servizi abilitati:

```bash
systemctl list-unit-files --type=service | grep enabled
```

## 3. Controllare lo stato del supervisore

```bash
sudo systemctl status supervisore
```

Questo comando mostra:

- se il servizio e' attivo
- eventuali errori recenti
- il comando esatto usato per avviare il supervisore

## 4. Fermare il supervisore

Per fermarlo subito:

```bash
sudo systemctl stop supervisore
```

Per verificare:

```bash
sudo systemctl status supervisore
```

## 5. Disabilitare l'avvio automatico

Se non vuoi che parta al riavvio del Raspberry/Linux:

```bash
sudo systemctl disable supervisore
```

Controllo:

```bash
systemctl is-enabled supervisore
```

Se risponde `disabled`, l'avvio automatico e' stato tolto correttamente.

## 6. Riabilitare l'avvio automatico in futuro

Quando vorrai riattivarlo:

```bash
sudo systemctl enable supervisore
sudo systemctl start supervisore
```

Controllo:

```bash
sudo systemctl status supervisore
systemctl is-enabled supervisore
```

## 7. Riavviare il servizio

Se il servizio e' gia' configurato ma vuoi solo riavviarlo:

```bash
sudo systemctl restart supervisore
```

## 8. Vedere i log del supervisore

Per seguire i log in tempo reale:

```bash
journalctl -u supervisore -f
```

Per vedere gli ultimi log senza modalita' live:

```bash
journalctl -u supervisore -n 100
```

## 9. Vedere il file del servizio

Per sapere da dove viene avviato il supervisore:

```bash
systemctl cat supervisore
```

Questo mostra il contenuto del file `systemd`, ad esempio:

- `User=...`
- `WorkingDirectory=...`
- `ExecStart=...`
- `EnvironmentFile=...`

## 10. Se il supervisore non e' un servizio systemd

Se `systemctl` non mostra il supervisore, potrebbe essere stato avviato manualmente.

Per controllare i processi:

```bash
ps aux | grep uvicorn
ps aux | grep python
```

In questo caso non sta partendo automaticamente tramite `systemd`, ma come processo lanciato manualmente o in background.

## 11. Altri possibili avvii automatici

Oltre a `systemd`, controlla anche:

```bash
crontab -l
sudo crontab -l
ls /etc/cron.d
ls /etc/init.d
cat /etc/rc.local
```

## 12. Caso pratico per il tuo supervisore

Se vedi:

```text
supervisore.service loaded active running Supervisore PLC
```

allora:

- il supervisore e' attivo
- e' gestito da `systemd`
- molto probabilmente parte da solo al boot se risulta `enabled`

Per tenerlo solo manuale:

```bash
sudo systemctl stop supervisore
sudo systemctl disable supervisore
```

Poi, se vuoi avviarlo a mano:

```bash
cd ~/Supervisore/SupervisorePLC_Angular
source .venv/bin/activate
python -m uvicorn app:app --host 0.0.0.0 --port 8000
```
