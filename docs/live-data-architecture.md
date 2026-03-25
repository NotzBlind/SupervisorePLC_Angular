# Architettura Dati Live

## Scopo

Questo documento descrive come funziona la parte "live" del supervisore PLC nella versione attuale del progetto, con particolare attenzione a:

- polling dei PLC
- costruzione dello snapshot live
- pubblicazione via WebSocket
- aggregazione di macchine e stazioni
- gestione di PLC lenti o in timeout
- punti che impattano sulle prestazioni

I riferimenti principali nel codice sono:

- [app.py](/c:/Users/leona/Desktop/Supervisore/SupervisorePLC_V8.6_Angular/app.py)
- [core/live.py](/c:/Users/leona/Desktop/Supervisore/SupervisorePLC_V8.6_Angular/core/live.py)
- [core/runtime.py](/c:/Users/leona/Desktop/Supervisore/SupervisorePLC_V8.6_Angular/core/runtime.py)
- [core/fins_client.py](/c:/Users/leona/Desktop/Supervisore/SupervisorePLC_V8.6_Angular/core/fins_client.py)

## Vista generale

Il flusso live è diviso in quattro parti:

1. Un worker dedicato legge ciascun PLC configurato.
2. I dati letti vengono salvati in una cache in memoria per PLC.
3. Un poller centrale unisce le cache e costruisce uno snapshot globale coerente.
4. Lo snapshot viene inviato ai client Angular tramite `/ws/live`.

In questo modo:

- un PLC lento non blocca direttamente la lettura degli altri
- il frontend riceve sempre un unico payload coerente
- la logica OEE, dashboard e preventiva lavora su uno snapshot già ricomposto

## Componenti principali

### `app.py`

Imposta l'intervallo live globale:

- `POLL_INTERVAL_MS = 500`
- assegna questo valore a `live.POLL_INTERVAL_MS`
- avvia `live.poller_loop()` allo startup
- espone il websocket `/ws/live`

Il websocket `/ws/live`:

- accetta la connessione
- registra il client in `live.ws_clients`
- invia subito l'ultimo snapshot disponibile
- poi lascia aperta la connessione per i broadcast successivi

### `core/live.py`

Gestisce il ciclo live asincrono:

- `ws_clients`: insieme dei client websocket connessi
- `latest_snapshot`: ultimo snapshot globale disponibile
- `plc_cache`: cache per-PLC dei valori letti
- `plc_tasks`: task attivi dei worker PLC
- `plc_backoff`: intervallo corrente di polling per ogni PLC

Le funzioni principali sono:

- `poller_loop()`
- `_plc_worker_loop(plc_id)`
- `broadcast_json(payload)`

### `core/runtime.py`

Gestisce la parte di lettura/decodifica dei dati PLC:

- crea il client FINS dal PLC configurato
- serializza le operazioni con un lock per PLC
- legge i campi configurati
- decodifica i tipi dati Omron
- compone gli aggregati macchina/stazione

Le funzioni chiave sono:

- `read_plc_snapshot(plc, now_ms=...)`
- `build_snapshot_from_parts(cfg, values, plc_status, now_ms=...)`

### `core/fins_client.py`

Implementa il protocollo FINS via UDP:

- `read_dm_words(...)`
- `write_dm_words(...)`
- `read_bit(...)`
- `write_bit(...)`

Il client usa richieste UDP sincrone con timeout configurabile.

## Ciclo live nel dettaglio

### 1. Avvio dei worker PLC

`poller_loop()` carica la configurazione e confronta l'elenco dei PLC definiti con i task già attivi:

- se trova un PLC nuovo, crea `asyncio.create_task(_plc_worker_loop(plc.id))`
- se un PLC è stato rimosso dalla config, cancella il relativo worker

Questo rende il sistema allineato alla configurazione corrente senza cambiare l'API.

### 2. Polling per-PLC

Ogni `_plc_worker_loop(plc_id)`:

1. ricarica la configurazione
2. cerca il PLC con quell'`id`
3. chiama `read_plc_snapshot(plc, now_ms=...)` in un thread
4. salva il risultato in `plc_cache`
5. aspetta il proprio intervallo di polling

Questo è importante perché il polling di un PLC non è più accodato in serie a tutti gli altri.

### 3. Costruzione dello snapshot globale

Il `poller_loop()` centrale:

1. copia `plc_cache`
2. unisce tutti i `values` per PLC
3. unisce tutti i `plc_status`
4. se un PLC non ha ancora dati, lo marca come `In attesa primo poll`
5. chiama `build_snapshot_from_parts(...)`
6. arricchisce lo snapshot con gli allarmi preventiva
7. aggiorna `latest_snapshot`
8. fa broadcast ai client websocket

Il frontend quindi non legge direttamente da singoli PLC: legge sempre uno snapshot globale già composto dal backend.

## Come vengono letti i campi dal PLC

### Lock per PLC

In `core/runtime.py` esiste `_plc_lock(plc_id)`.

Serve per evitare che letture live e scritture concorrenti sullo stesso PLC Omron si disturbino a vicenda.

Quindi:

- PLC diversi possono essere lavorati in parallelo
- sullo stesso PLC le operazioni FINS restano serializzate

### Lettura batch dei DM contigui

La parte ottimizzata recentemente è in `read_plc_snapshot(...)`.

Prima:

- per ogni variabile `UINT16`, `INT16`, `REAL`, `UINT32`, `INT32`
- veniva fatta una chiamata FINS separata

Adesso:

- i campi non `BOOL_BIT` vengono raggruppati per intervalli DM contigui
- ogni intervallo viene letto con una sola `read_dm_words(start_dm, words)`
- i singoli campi vengono poi decodificati localmente dalla cache `words_by_dm`

Esempio:

Se un PLC ha:

- `GoodCount` su DM100
- `ScrapCount` su DM101
- `OEE` su DM102-103

prima servivano 3 letture; ora può bastarne 1 sola sul blocco DM100-DM103.

### Lettura dei `BOOL_BIT`

I campi `BOOL_BIT` restano letti singolarmente con `read_bit(...)`.

Questo mantiene semplice la logica e riduce il rischio di cambiare il comportamento dei bit.

## Decodifica tipi dati

La funzione `_decode_field_from_words(...)` ricostruisce il valore corretto in base al tipo configurato:

- `UINT16`
- `INT16`
- `REAL`
- `UINT32`
- `INT32`

Per i tipi a 32 bit viene rispettato anche `word_order`:

- `LOW_HIGH`
- `HIGH_LOW`

Questo è importante perché due PLC o due mappe dati possono rappresentare lo stesso numero con ordine word differente.

## Stato connessione PLC

Per ogni PLC il backend mantiene un `plc_status` con:

- `ok`
- `error`
- `ts_ms`

Questo stato viene usato dal frontend per mostrare se il PLC è connesso o disconnesso.

Se la lettura del PLC fallisce:

- lo stato va a `ok = false`
- l'errore viene salvato
- per i campi di default il valore può essere restituito come `None`

## Backoff sui PLC in errore

Per evitare che un PLC guasto o in timeout rallenti troppo il sistema, in `core/live.py` è stato introdotto `plc_backoff`.

Comportamento:

- se il PLC risponde bene, torna all'intervallo normale
- se fallisce, il suo intervallo cresce progressivamente
- il massimo è 8 secondi

Questo aiuta in scenari come:

- PLC spento
- IP errato
- cavo scollegato
- timeout ripetuti

Senza backoff, un PLC KO verrebbe colpito continuamente e consumerebbe tempo di rete e CPU inutilmente.

## Struttura dello snapshot live

Lo snapshot contiene almeno:

- `ok`
- `timestamp_ms`
- `values`
- `plc_status`
- `machines`
- `preventive_alarms`

### `values`

Contiene le variabili live indicizzate con chiave:

- `PLC_ID.NomeVariabile`

Esempio:

- `PLC1.GoodCount`
- `PLC1.ScrapCount`

Ogni voce contiene metadati e valore:

- `type`
- `dm`
- `bit`
- `area`
- `access`
- `word_order`
- `is_default`
- `value`

### `machines`

`build_snapshot_from_parts(...)` usa la configurazione macchine/stazioni per costruire gli aggregati della dashboard:

- buoni
- scarti
- teorici
- totale
- Availability
- Performance
- Quality
- OEE

Il backend quindi non spedisce solo tag grezzi PLC, ma anche dati già pronti per la UI.

## Calcolo OEE nella pipeline live

Per ogni stazione:

- `good_var` default: `GoodCount`
- `scrap_var` default: `ScrapCount`
- `toric_var` tecnico: `TeoricCount`

Il totale pezzi usato nell'OEE è:

- `good + scrap`

L'OEE viene calcolato con:

- Availability = `OperatingTime / PlannedProductionTime`
- Performance = `(IdealCycleTime * TotalCount) / OperatingTime`
- Quality = `GoodCount / TotalCount`

`IdealCycleTime` non arriva dal PLC: è configurato manualmente sulla stazione.

## Allarmi preventiva

Dopo la costruzione dello snapshot, `poller_loop()` chiama `process_preventive_alarms(snap)`.

Questa fase:

- analizza i valori live correnti
- aggiorna gli allarmi preventiva
- restituisce `preventive_alarms.active`

Quindi la preventiva lavora sui dati già consolidati nel live, non leggendo direttamente i PLC.

## Invio al frontend

Ogni ciclo del poller:

1. aggiorna `latest_snapshot`
2. serializza lo snapshot in JSON
3. lo invia a tutti i websocket registrati

Il frontend Angular usa `/ws/live` per:

- aggiornare la dashboard
- mostrare lo stato connessione PLC
- aggiornare i gauge
- popolare i valori live nelle pagine di configurazione

## Perché prima un PLC lento rallentava tutto

Nel modello precedente il problema principale era il polling di tutti i PLC in modo più seriale e la lettura di molti campi uno per uno.

Quindi:

- un PLC in timeout aggiungeva latenza ad ogni ciclo
- un PLC con molti campi faceva molte richieste FINS separate
- lo snapshot globale arrivava più lentamente

Le due migliorie più importanti introdotte sono:

1. worker per-PLC
2. batch read dei DM contigui

Questo non elimina ogni collo di bottiglia, ma cambia molto il comportamento quando hai più PLC o PLC non sempre raggiungibili.

## Limiti attuali

La pipeline live è più robusta, ma ci sono ancora limiti noti:

- i `BOOL_BIT` vengono ancora letti uno a uno
- il client FINS crea ancora un socket per richiesta
- ogni worker ricarica la config a ogni ciclo
- il websocket invia snapshot completi, non delta

Questi punti non impediscono il funzionamento, ma sono le aree naturali di ottimizzazione futura.

## Prossimi miglioramenti sensati

Se in futuro vorrai spingere ancora di più le prestazioni, i passi naturali sono:

1. raggruppare anche parte delle letture bit quando possibile
2. riusare socket/client FINS per PLC
3. evitare il reload completo della config a ogni giro worker
4. inviare al frontend delta mirati invece di snapshot sempre completi

## Riassunto finale

La parte live oggi funziona così:

- il backend avvia un worker per ogni PLC
- ogni worker legge il proprio PLC e aggiorna una cache dedicata
- il poller centrale unisce le cache e costruisce uno snapshot globale
- lo snapshot viene arricchito con gli allarmi preventiva
- il backend lo invia ai client Angular via `/ws/live`

Le ottimizzazioni che contano davvero nella versione attuale sono:

- separazione del polling per PLC
- backoff sui PLC in errore
- lettura batch dei registri DM contigui

Questa architettura mantiene un buon equilibrio tra:

- semplicità del codice
- stabilità in presenza di PLC offline
- velocità di aggiornamento
- compatibilità con il frontend esistente
