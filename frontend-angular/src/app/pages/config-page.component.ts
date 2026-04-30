import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { NgClass, NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PageShellComponent } from '../shared/page-shell.component';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ConfigPayload, PlcAccess, PlcArea, PlcConfigRecord, PlcDataType, PlcField } from '../core/models';
import { ToastService } from '../core/toast.service';

interface LiveRow {
  key: string;
  name: string;
  type: PlcDataType;
  dm: number | string;
  nodeId: string | null;
  bit: number | null;
  area: PlcArea;
  access: PlcAccess;
  value: string;
  canWrite: boolean;
}

type FieldErrorColumn = 'name' | 'area' | 'dm' | 'bit';

interface ValidationState {
  messages: string[];
  cellErrors: Set<string>;
}

interface ConfigErrorEntry {
  ts: string;
  tsMs: number;
  messages: string[];
}

@Component({
  standalone: true,
  imports: [NgIf, NgFor, NgClass, FormsModule, PageShellComponent],
  template: `
    <app-page-shell
      pageTitle="Configurazione PLC"
      pageSubtitle="Configurazione variabili Lettura/Scrittura per supervisore"
    >
      <div actions class="toolbar wrap" *ngIf="auth.canAdmin()">
        <button (click)="loadConfig()">Ricarica</button>
        <button class="primary" (click)="saveConfig()">Salva config</button>
        <button (click)="startAddPlc()">Aggiungi PLC</button>
        <button (click)="removeCurrentPlc()" [disabled]="!currentPlc">Rimuovi PLC</button>
      </div>

      <ng-container *ngIf="auth.canAdmin(); else forbidden">
        <section class="card stack error-section" *ngIf="configErrors().length">
          <div class="error-box persistent-error-box">
            <strong>Errori Config</strong>
            <div class="small">Questi messaggi arrivano dalla validazione del backend.</div>
            <ul>
              <li *ngFor="let message of configErrors()">{{ message }}</li>
            </ul>
          </div>
        </section>

        <section class="card stack error-section">
          <div class="error-box persistent-error-box history-box collapsible-error-box">
            <button class="error-toggle-btn" (click)="toggleConfigErrorHistory()">
              <span>Storico errori config: {{ configErrorHistory().length }}</span>
              <span>{{ configErrorHistoryOpen() ? 'Nascondi' : 'Mostra' }}</span>
            </button>
            <div *ngIf="configErrorHistoryOpen()">
              <div class="history-head">
                <div class="small" *ngIf="!configErrorHistory().length">Nessun errore registrato.</div>
                <button class="history-clear-btn" (click)="clearConfigErrorHistory()">Elimina Log</button>
              </div>
              <ul class="history-list" *ngIf="configErrorHistory().length">
                <li *ngFor="let entry of configErrorHistory()">
                  <div class="history-ts">{{ entry.ts }}</div>
                  <ul>
                    <li *ngFor="let message of entry.messages">{{ message }}</li>
                  </ul>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section class="card stack" *ngIf="addingPlc()">
          <div class="toolbar wrap">
            <h3 style="margin:0;">Nuovo PLC</h3>
            <div class="small">Prima crei il PLC, poi compili i campi nella tabella.</div>
          </div>
          <div class="error-box" *ngIf="newPlcIdConflict()">
            <strong>ID PLC duplicato</strong>
            <div class="small">Esiste già un PLC con ID "{{ normalizedNewPlcId() }}". Scegli un ID diverso prima di crearlo.</div>
          </div>
          <div class="grid plc-form-grid">
            <div>
              <label>ID PLC</label>
              <input [(ngModel)]="newPlc.id" placeholder="Es: PLC2" [class.input-error]="newPlcIdConflict()" />
            </div>
            <div>
              <label>IP PLC</label>
              <input
                *ngIf="isNewPlcFins(); else newProtocolIp"
                [(ngModel)]="newPlc.fins!.plc_ip"
                placeholder="192.168.0.10"
              />
              <ng-template #newProtocolIp>
                <input *ngIf="isNewPlcModbus()" [(ngModel)]="newPlc.modbus!.plc_ip" placeholder="192.168.0.10" />
                <input *ngIf="isNewPlcOpcUa()" [(ngModel)]="newPlc.opcua!.endpoint_url" placeholder="opc.tcp://192.168.0.10:4840" />
              </ng-template>
            </div>
            <div *ngIf="!isNewPlcOpcUa()">
              <label>{{ isNewPlcModbus() ? 'Unit ID' : 'PLC node' }}</label>
              <input
                *ngIf="!isNewPlcModbus(); else newModbusUnit"
                [(ngModel)]="newPlc.fins!.plc_node"
                type="number"
              />
              <ng-template #newModbusUnit>
                <input [(ngModel)]="newPlc.modbus!.unit_id" type="number" />
              </ng-template>
            </div>
            <div *ngIf="!isNewPlcOpcUa()">
              <label>PLC port</label>
              <input
                *ngIf="!isNewPlcModbus(); else newModbusPort"
                [(ngModel)]="newPlc.fins!.plc_port"
                type="number"
              />
              <ng-template #newModbusPort>
                <input [(ngModel)]="newPlc.modbus!.plc_port" type="number" />
              </ng-template>
            </div>
            <div *ngIf="!isNewPlcModbus() && !isNewPlcOpcUa()">
              <label>Local node</label>
              <input [(ngModel)]="newPlc.fins!.local_node" type="number" />
            </div>
            <div *ngIf="isNewPlcOpcUa()">
              <label>Security mode</label>
              <select [(ngModel)]="newPlc.opcua!.security_mode">
                <option value="None">None</option>
                <option value="Sign">Sign</option>
                <option value="SignAndEncrypt">SignAndEncrypt</option>
              </select>
            </div>
            <div *ngIf="isNewPlcOpcUa()">
              <label>Security policy</label>
              <input [(ngModel)]="newPlc.opcua!.security_policy" placeholder="None" />
            </div>
            <div *ngIf="isNewPlcOpcUa()">
              <label>Username</label>
              <input [(ngModel)]="newPlc.opcua!.username" />
            </div>
            <div *ngIf="isNewPlcOpcUa()">
              <label>Password</label>
              <input [(ngModel)]="newPlc.opcua!.password" type="password" />
            </div>
            <div *ngIf="isNewPlcOpcUa()">
              <label>Session timeout (ms)</label>
              <input [(ngModel)]="newPlc.opcua!.session_timeout_ms" type="number" />
            </div>
            <div>
              <label>Protocollo</label>
              <select [(ngModel)]="newPlc.protocol" (ngModelChange)="onProtocolChange(newPlc)">
                <option value="FINS">FINS</option>
                <option value="MODBUS_TCP">Modbus TCP</option>
                <option value="OPC_UA">OPC UA</option>
              </select>
            </div>
          </div>
          <div class="toolbar wrap">
            <button class="primary" (click)="confirmAddPlc()" [disabled]="newPlcIdConflict()">Crea PLC</button>
            <button (click)="cancelAddPlc()">Annulla</button>
          </div>
        </section>

        <section class="card stack" *ngIf="config().plcs.length; else noPlc">
          <div class="error-box plc-warning-banner" *ngIf="currentStatus()?.warning as warning">
            <strong>Avviso PLC</strong>
            <div class="small">{{ currentPlc?.id || 'PLC' }}: {{ warning }}</div>
          </div>

          <div class="tab-strip">
            <button
              *ngFor="let plc of config().plcs; let i = index"
              class="tab-btn"
              [ngClass]="{ active: i === selectedTabIndex && plcDetailsOpen(), 'tab-btn-warning': hasPlcWarning(plc.id) }"
              (click)="selectTab(i)"
            >
              <span>{{ plc.id || ('PLC ' + (i + 1)) }}</span>
              <span *ngIf="hasPlcWarning(plc.id)" class="tab-alert-dot" [title]="plcWarningText(plc.id) || 'Avviso PLC'"></span>
              <span
                class="tab-status"
                [ngClass]="{
                  'tab-status-ok': plcStatus(plc.id)?.ok,
                  'tab-status-ko': plcStatus(plc.id) && !plcStatus(plc.id)?.ok,
                  'tab-status-unknown': !plcStatus(plc.id)
                }">
                {{ plcStatusLabel(plc.id) }}
              </span>
            </button>
          </div>

          <ng-container *ngIf="currentPlc">
          <div class="grid plc-header-grid">
            <div>
              <label>ID</label>
              <input [(ngModel)]="currentPlc.id" (ngModelChange)="normalizeCurrentIds()" />
            </div>
            <div>
              <label>Protocollo</label>
              <select [(ngModel)]="currentPlc.protocol" [disabled]="connectionLocked()" (ngModelChange)="onProtocolChange(currentPlc)">
                <option value="FINS">FINS</option>
                <option value="MODBUS_TCP">Modbus TCP</option>
                <option value="OPC_UA">OPC UA</option>
              </select>
            </div>
            <div>
              <label>IP PLC</label>
              <input
                *ngIf="isCurrentPlcFins(); else currentProtocolIp"
                [(ngModel)]="currentPlc.fins!.plc_ip"
                [disabled]="connectionLocked()"
              />
              <ng-template #currentProtocolIp>
                <input *ngIf="isCurrentPlcModbus()" [(ngModel)]="currentPlc.modbus!.plc_ip" [disabled]="connectionLocked()" />
                <input *ngIf="isCurrentPlcOpcUa()" [(ngModel)]="currentPlc.opcua!.endpoint_url" [disabled]="connectionLocked()" />
              </ng-template>
            </div>
            <div *ngIf="!isCurrentPlcOpcUa()">
              <label>{{ isCurrentPlcModbus() ? 'Unit ID' : 'PLC node' }}</label>
              <input
                *ngIf="!isCurrentPlcModbus(); else currentModbusUnit"
                [(ngModel)]="currentPlc.fins!.plc_node"
                type="number"
                [disabled]="connectionLocked()"
              />
              <ng-template #currentModbusUnit>
                <input [(ngModel)]="currentPlc.modbus!.unit_id" type="number" [disabled]="connectionLocked()" />
              </ng-template>
            </div>
            <div *ngIf="!isCurrentPlcOpcUa()">
              <label>PLC port</label>
              <input
                *ngIf="!isCurrentPlcModbus(); else currentModbusPort"
                [(ngModel)]="currentPlc.fins!.plc_port"
                type="number"
                [disabled]="connectionLocked()"
              />
              <ng-template #currentModbusPort>
                <input [(ngModel)]="currentPlc.modbus!.plc_port" type="number" [disabled]="connectionLocked()" />
              </ng-template>
            </div>
            <div *ngIf="!isCurrentPlcModbus() && !isCurrentPlcOpcUa()">
              <label>Local node</label>
              <input [(ngModel)]="currentPlc.fins!.local_node" type="number" [disabled]="connectionLocked()" />
            </div>
            <div *ngIf="isCurrentPlcOpcUa()">
              <label>Security mode</label>
              <select [(ngModel)]="currentPlc.opcua!.security_mode" [disabled]="connectionLocked()">
                <option value="None">None</option>
                <option value="Sign">Sign</option>
                <option value="SignAndEncrypt">SignAndEncrypt</option>
              </select>
            </div>
            <div *ngIf="isCurrentPlcOpcUa()">
              <label>Security policy</label>
              <input [(ngModel)]="currentPlc.opcua!.security_policy" [disabled]="connectionLocked()" />
            </div>
            <div *ngIf="isCurrentPlcOpcUa()">
              <label>Username</label>
              <input [(ngModel)]="currentPlc.opcua!.username" [disabled]="connectionLocked()" />
            </div>
            <div *ngIf="isCurrentPlcOpcUa()">
              <label>Password</label>
              <input [(ngModel)]="currentPlc.opcua!.password" type="password" [disabled]="connectionLocked()" />
            </div>
            <div *ngIf="isCurrentPlcOpcUa()">
              <label>Session timeout (ms)</label>
              <input [(ngModel)]="currentPlc.opcua!.session_timeout_ms" type="number" [disabled]="connectionLocked()" />
            </div>
          </div>

          <div class="small" *ngIf="connectionLocked()">
            Parametri di collegamento bloccati: questo PLC sta ricevendo i dati dalla modalita debug.
          </div>

          <div class="toolbar wrap">
            <div class="stack" style="gap:10px; align-items:flex-start;">
              <h3 style="margin:0;">Variabili PLC</h3>
              <button (click)="addField()">Aggiungi variabile</button>
            </div>
            <button class="danger" (click)="requestSelectedFieldsDelete()" [disabled]="selectedFieldCount() === 0">
              Elimina variabili selezionate ({{ selectedFieldCount() }})
            </button>
            <div
              class="trash-dropzone"
              [ngClass]="{ active: dragTrashActive() }"
              (dragover)="onTrashDragOver($event)"
              (dragleave)="onTrashDragLeave()"
              (drop)="onTrashDrop($event)"
              title="Trascina qui una variabile per eliminarla"
            >
              <span class="trash-icon">🗑</span>
              <span>Cestino</span>
            </div>
          </div>

          <div class="drag-screen-actions" *ngIf="draggingFieldIndex() !== null && dragMode() === 'delete'">
            <div class="delete-drag-preview" *ngIf="draggingField() as field">
              <div class="delete-drag-preview-title">Variabile selezionata</div>
              <div class="delete-drag-preview-name">{{ field.name || 'Senza nome' }}</div>
              <div class="delete-drag-preview-meta">
                <span>{{ dataTypeLabel(field.data_type) }}</span>
                <span>{{ fieldAddressLabel(field) }}</span>
              </div>
            </div>
            <div
              class="drag-screen-zone delete"
              [ngClass]="{ active: dragDeleteActive() }"
            >
              <span class="drag-screen-icon">🗑</span>
              <strong>Elimina</strong>
              <span class="small">Trascina qui per eliminare</span>
            </div>
          </div>

          <div class="confirm-delete-overlay" *ngIf="pendingDeleteFields().length">
            <div class="confirm-delete-card">
              <div class="confirm-delete-title">Conferma eliminazione</div>
              <div class="confirm-delete-text" *ngIf="pendingDeleteFields().length === 1; else bulkDeleteText">
                Sei sicuro di voler eliminare la variabile
                <strong>"{{ pendingDeleteFields()[0].name || 'Senza nome' }}"</strong>?
              </div>
              <ng-template #bulkDeleteText>
                <div class="confirm-delete-text">
                  Sei sicuro di voler eliminare queste variabili?
                </div>
              </ng-template>
              <div class="confirm-delete-meta" *ngIf="pendingDeleteFields().length === 1">
                <span>{{ dataTypeLabel(pendingDeleteFields()[0].data_type) }}</span>
                <span>{{ fieldAddressLabel(pendingDeleteFields()[0]) }}</span>
              </div>
              <div class="confirm-delete-list" *ngIf="pendingDeleteFields().length > 1">
                <div class="confirm-delete-list-item" *ngFor="let field of pendingDeleteFields()">
                  {{ field.name || 'Senza nome' }}
                </div>
              </div>
              <div class="toolbar wrap confirm-delete-actions">
                <button (click)="cancelPendingDelete()">Annulla</button>
                <button class="danger" (click)="confirmPendingDelete()">Elimina</button>
              </div>
            </div>
          </div>

          <div class="legend">
            <span class="legend-item">
              <span class="legend-swatch legend-default"></span>
              Variabili di default
            </span>
            <span class="legend-item">
              <span class="legend-swatch legend-custom"></span>
              Variabili create dall'utente
            </span>
          </div>

          <div class="error-box" *ngIf="currentValidationMessages().length">
            <strong>Conflitti configurazione</strong>
            <div class="small">Correggi duplicati o sovrapposizioni di indirizzo prima di salvare.</div>
            <ul>
              <li *ngFor="let message of currentValidationMessages()">{{ message }}</li>
            </ul>
          </div>

          <div class="table-wrap">
            <table class="config-table">
              <thead>
                <tr>
                  <th class="select-cell">
                    <input
                      class="modern-checkbox"
                      type="checkbox"
                      [checked]="allFieldsSelected()"
                      [disabled]="!currentFields().length"
                      (change)="toggleAllFieldsSelection($any($event.target).checked)"
                    />
                  </th>
                  <th></th>
                  <th>Nome</th>
                  <th>Tipo</th>
                  <th>Area</th>
                  <th>{{ registerColumnLabel() }}</th>
                  <th>Bit</th>
                  <th>Accesso</th>
                  <th>Word order</th>
                  <th>Azioni</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  *ngFor="let field of currentFields(); let i = index"
                  [ngClass]="{
                    'row-default': field.is_default,
                    dragging: draggingFieldIndex() === i,
                    'drop-target': dragOverFieldIndex() === i,
                    'drop-target-before': dragOverFieldIndex() === i && dragDropPosition() === 'before',
                    'drop-target-after': dragOverFieldIndex() === i && dragDropPosition() === 'after'
                  }"
                  (dragover)="onFieldDragOver($event, i)"
                  (dragleave)="onFieldDragLeave(i)"
                  (drop)="onFieldDrop($event, i)"
                >
                  <td class="select-cell">
                    <input
                      class="modern-checkbox"
                      type="checkbox"
                      [checked]="isFieldSelected(field)"
                      (change)="toggleFieldSelection(field, $any($event.target).checked)"
                    />
                  </td>
                  <td class="drag-cell">
                    <button
                      type="button"
                      class="drag-handle"
                      title="Trascina per riordinare"
                      aria-label="Trascina per riordinare"
                      draggable="true"
                      (dragstart)="onFieldDragStart($event, i, 'reorder')"
                      (dragend)="onFieldDragEnd()"
                    >⋮⋮</button>
                    <div
                      class="drop-indicator"
                      *ngIf="dragOverFieldIndex() === i && draggingFieldIndex() !== i"
                      aria-hidden="true"
                    >
                      <span>↑</span>
                      <span>↓</span>
                    </div>
                  </td>
                  <td [ngClass]="{ 'cell-error': hasFieldError(i, 'name') }">
                    <div
                      class="drop-indicator-inline"
                      *ngIf="dragOverFieldIndex() === i && draggingFieldIndex() !== i"
                      aria-hidden="true"
                    >
                      {{ dragDropPosition() === 'after' ? 'DROP BELOW' : 'DROP ABOVE' }}
                    </div>
                    <input [(ngModel)]="field.name" (ngModelChange)="touchValidation()" />
                  </td>
                  <td>
                    <select [(ngModel)]="field.data_type" (ngModelChange)="onTypeChange(field)">
                      <option *ngFor="let type of availableDataTypes()" [value]="type">{{ dataTypeLabel(type) }}</option>
                    </select>
                  </td>
                  <td [ngClass]="{ 'cell-error': hasFieldError(i, 'area') }">
                    <ng-container *ngIf="!isCurrentPlcModbus() && !isCurrentPlcOpcUa(); else protocolAreaCell">
                      <select [(ngModel)]="field.area" (ngModelChange)="onAreaChange(field)">
                        <option [ngValue]="null">-</option>
                        <option *ngFor="let area of availableAreas(field)" [ngValue]="area">{{ area }}</option>
                      </select>
                    </ng-container>
                    <ng-template #protocolAreaCell>
                      <span class="small">{{ modbusAreaLabel(field) }}</span>
                    </ng-template>
                  </td>
                  <td [ngClass]="{ 'cell-error': hasFieldError(i, 'dm') }">
                    <input *ngIf="!isCurrentPlcOpcUa(); else opcNodeInput" [(ngModel)]="field.dm" (ngModelChange)="touchValidation()" type="number" />
                    <ng-template #opcNodeInput>
                      <input [(ngModel)]="field.node_id" (ngModelChange)="touchValidation()" type="text" placeholder="ns=2;s=My.Node" />
                    </ng-template>
                  </td>
                  <td [ngClass]="{ 'cell-error': hasFieldError(i, 'bit') }">
                    <ng-container *ngIf="!isCurrentPlcModbus() && !isCurrentPlcOpcUa(); else modbusBitCell">
                      <input [(ngModel)]="field.bit" (ngModelChange)="touchValidation()" type="number" [disabled]="!isBitEditable(field)" />
                    </ng-container>
                    <ng-template #modbusBitCell>
                      <span class="small">-</span>
                    </ng-template>
                  </td>
                  <td>
                    <select [(ngModel)]="field.access" (ngModelChange)="touchValidation()">
                      <option *ngFor="let access of accessModes" [ngValue]="access">{{ access }}</option>
                    </select>
                  </td>
                  <td>
                    <select [(ngModel)]="field.word_order" (ngModelChange)="touchValidation()" [disabled]="isBoolDataType(field.data_type)">
                      <option [ngValue]="'LOW_HIGH'">LOW_HIGH</option>
                      <option [ngValue]="'HIGH_LOW'">HIGH_LOW</option>
                    </select>
                  </td>
                  <td class="trash-cell">
                    <button
                      type="button"
                      class="trash-drag-button"
                      title="Trascina per eliminare o annullare"
                      aria-label="Trascina per eliminare o annullare"
                      (pointerdown)="onDeletePointerStart($event, i)"
                    >
                      <svg class="trash-row-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M9 3h6l1 2h4v2H4V5h4l1-2Zm1 6h2v8h-2V9Zm4 0h2v8h-2V9ZM7 9h2v8H7V9Zm-1 11h12l1-12H5l1 12Z"
                          fill="currentColor"
                        />
                      </svg>
                    </button>
                  </td>
                </tr>
                <tr *ngIf="!currentFields().length">
                  <td [attr.colspan]="configTableColspan()">Nessun campo configurato per questo PLC</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="toolbar wrap live-head">
            <div>
              <h3 style="margin:0;">Live</h3>
              <div class="small">Vista tabellare come la versione precedente. Aggiornamento valori via WebSocket.</div>
            </div>
            <div class="status-box" [ngClass]="{ 'status-ok': currentStatus()?.ok, 'status-ko': currentStatus() && !currentStatus()?.ok }">
              <strong>Stato PLC:</strong>
              <span *ngIf="!currentStatus()"> nessun dato</span>
              <span *ngIf="currentStatus()"> {{ currentStatusText() }}</span>
            </div>
          </div>

          <div class="table-wrap">
            <table class="live-table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Valore</th>
                  <th>Tipo</th>
                  <th>Area</th>
                  <th>{{ registerColumnLabel() }}</th>
                  <th>Bit</th>
                  <th>Write</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let row of liveRows(); trackBy: trackLiveRow">
                  <td>{{ row.name }}</td>
                  <td class="mono">{{ row.value }}</td>
                  <td>{{ dataTypeLabel(row.type) }}</td>
                  <td>{{ liveAreaLabel(row) }}</td>
                  <td>{{ row.dm }}</td>
                  <td>{{ liveBitLabel(row) }}</td>
                  <td>
                    <div class="inline-form" *ngIf="row.canWrite; else noWrite">
                      <ng-container *ngIf="isBoolDataType(row.type); else numericWrite">
                        <button class="success" (click)="writeBool(row, true)">ON</button>
                        <button class="danger" (click)="writeBool(row, false)">OFF</button>
                      </ng-container>
                      <ng-template #numericWrite>
                        <input
                          [ngModel]="writeMap[row.key]"
                          (ngModelChange)="onWriteInput(row.key, $event)"
                          placeholder="valore"
                        />
                        <button (click)="write(row)">Scrivi</button>
                      </ng-template>
                    </div>
                    <ng-template #noWrite><span class="small">-</span></ng-template>
                  </td>
                </tr>
                <tr *ngIf="!liveRows().length">
                  <td [attr.colspan]="liveTableColspan()">Nessun dato live disponibile per il PLC selezionato</td>
                </tr>
              </tbody>
            </table>
          </div>
          </ng-container>
        </section>
      </ng-container>

      <ng-template #forbidden>
        <section class="card">Accesso consentito solo ad admin e superadmin.</section>
      </ng-template>

      <ng-template #noPlc>
        <section class="card">Nessun PLC configurato. Usa “Aggiungi PLC” per iniziare.</section>
      </ng-template>
    </app-page-shell>
  `,
  styles: [`
    .legend {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
      margin: 4px 0 12px;
      color: #8ea3c7;
      font-size: 13px;
    }

    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .legend-swatch {
      width: 14px;
      height: 14px;
      border-radius: 4px;
      border: 1px solid rgba(90, 121, 170, 0.24);
      display: inline-block;
    }

    .legend-default {
      background: rgba(34, 197, 94, 0.18);
      border-color: rgba(34, 197, 94, 0.4);
    }

    .legend-custom {
      background: rgba(9, 21, 49, 0.95);
    }

    .config-table tbody tr.row-default {
      background: rgba(34, 197, 94, 0.08);
    }

    .config-table tbody tr:not(.row-default) {
      background: rgba(9, 21, 49, 0.12);
    }

    .config-table tbody tr.dragging {
      opacity: 0.55;
    }

    .config-table tbody tr.drop-target td {
      box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.45);
      background: rgba(56, 189, 248, 0.08);
    }

    .config-table tbody tr.drop-target-before td {
      border-top: 2px solid rgba(56, 189, 248, 0.9);
    }

    .config-table tbody tr.drop-target-after td {
      border-bottom: 2px solid rgba(56, 189, 248, 0.9);
    }

    .select-cell {
      width: 42px;
      text-align: center;
    }

    .select-cell input {
      cursor: pointer;
    }

    .modern-checkbox {
      appearance: none;
      -webkit-appearance: none;
      -moz-appearance: none;
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      min-width: 16px;
      max-width: 16px;
      min-height: 16px;
      max-height: 16px;
      width: 16px !important;
      height: 16px !important;
      border-radius: 4px;
      border: 1px solid rgba(148, 163, 184, 0.38);
      background: rgba(15, 23, 42, 0.54);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 0 0 1px rgba(2, 6, 23, 0.12);
      position: relative;
      vertical-align: middle;
      transition: border-color .16s ease, background .16s ease, box-shadow .16s ease, transform .12s ease;
    }

    .modern-checkbox:hover {
      border-color: rgba(56, 189, 248, 0.58);
      background: rgba(15, 23, 42, 0.72);
    }

    .modern-checkbox:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
      border-color: rgba(56, 189, 248, 0.78);
    }

    .modern-checkbox:checked {
      border-color: rgba(34, 197, 94, 0.92);
      background: linear-gradient(180deg, #22c55e 0%, #16a34a 100%);
      box-shadow: 0 10px 20px rgba(22, 163, 74, 0.18);
    }

    .modern-checkbox:checked::after {
      content: '';
      position: absolute;
      left: 50%;
      top: 50%;
      width: 3px;
      height: 6px;
      border: solid #f8fafc;
      border-width: 0 1.5px 1.5px 0;
      transform: translate(-50%, -60%) rotate(45deg);
    }

    .modern-checkbox:active {
      transform: scale(0.96);
    }

    .modern-checkbox:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .drag-cell {
      width: 44px;
      text-align: center;
      position: relative;
    }

    .drag-handle {
      cursor: grab;
      border: 1px dashed rgba(148, 163, 184, 0.32);
      background: rgba(15, 23, 42, 0.16);
      color: var(--muted, #94a3b8);
      border-radius: 10px;
      padding: 6px 8px;
      line-height: 1;
      font-size: 14px;
    }

    .drag-handle:active {
      cursor: grabbing;
    }

    .drop-indicator {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      color: #7dd3fc;
      font-size: 14px;
      font-weight: 800;
      line-height: 1;
      text-shadow: 0 0 12px rgba(56, 189, 248, 0.35);
      pointer-events: none;
    }

    .drop-indicator-inline {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 6px;
      padding: 4px 8px;
      border-radius: 999px;
      border: 1px solid rgba(56, 189, 248, 0.4);
      background: rgba(56, 189, 248, 0.14);
      color: #bae6fd;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.08);
      text-transform: uppercase;
    }

    .trash-dropzone {
      display: none;
      margin-left: auto;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 12px;
      border: 1px dashed rgba(239, 68, 68, 0.35);
      background: rgba(127, 29, 29, 0.08);
      color: #fca5a5;
      font-size: 13px;
      min-width: 110px;
      justify-content: center;
      transition: .15s ease;
    }

    .drag-screen-actions {
      position: fixed;
      inset: 0;
      z-index: 80;
      display: flex;
      justify-content: flex-end;
      pointer-events: none;
      background:
        linear-gradient(90deg,
          rgba(2, 6, 23, 0) 0%,
          rgba(2, 6, 23, 0) 72%,
          rgba(239, 68, 68, 0.05) 82%,
          rgba(239, 68, 68, 0.08) 100%);
    }

    .delete-drag-preview {
      position: fixed;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      min-width: 240px;
      max-width: min(420px, 60vw);
      padding: 14px 16px;
      border-radius: 18px;
      border: 1px solid rgba(248, 113, 113, 0.22);
      background: rgba(15, 23, 42, 0.28);
      backdrop-filter: blur(3px);
      color: #e2e8f0;
      box-shadow: 0 18px 60px rgba(2, 6, 23, 0.18);
      text-align: center;
    }

    .delete-drag-preview-title {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #fca5a5;
      margin-bottom: 6px;
    }

    .delete-drag-preview-name {
      font-size: 22px;
      font-weight: 800;
      color: #f8fafc;
      margin-bottom: 6px;
      word-break: break-word;
    }

    .delete-drag-preview-meta {
      display: inline-flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      font-size: 12px;
      color: #cbd5e1;
      opacity: 0.92;
    }

    .delete-drag-preview-meta span {
      padding: 4px 8px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.12);
    }

    .confirm-delete-overlay {
      position: fixed;
      inset: 0;
      z-index: 96;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(2, 6, 23, 0.42);
      backdrop-filter: blur(3px);
    }

    .confirm-delete-card {
      width: min(460px, calc(100vw - 32px));
      padding: 18px;
      border-radius: 20px;
      border: 1px solid rgba(248, 113, 113, 0.22);
      background: rgba(15, 23, 42, 0.94);
      box-shadow: 0 24px 70px rgba(2, 6, 23, 0.32);
    }

    .confirm-delete-title {
      font-size: 18px;
      font-weight: 800;
      color: #fee2e2;
      margin-bottom: 8px;
    }

    .confirm-delete-text {
      color: #e2e8f0;
      line-height: 1.45;
      margin-bottom: 10px;
    }

    .confirm-delete-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 14px;
    }

    .confirm-delete-meta span {
      padding: 4px 8px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.14);
      color: #cbd5e1;
      font-size: 12px;
    }

    .confirm-delete-list {
      max-height: 180px;
      overflow: auto;
      margin-bottom: 14px;
      padding: 10px;
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.58);
      border: 1px solid rgba(148, 163, 184, 0.12);
    }

    .confirm-delete-list-item + .confirm-delete-list-item {
      margin-top: 6px;
    }

    .confirm-delete-actions {
      justify-content: flex-end;
    }

    .drag-screen-zone {
      pointer-events: auto;
      width: 22vw;
      min-width: 180px;
      max-width: 300px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 24px;
      border-top: 2px dashed transparent;
      border-bottom: 2px dashed transparent;
      color: #cbd5e1;
      background: rgba(2, 6, 23, 0.14);
      backdrop-filter: blur(1px);
      transition: .15s ease;
    }

    .drag-screen-zone.delete {
      border-left: 1px solid rgba(239, 68, 68, 0.16);
    }

    .drag-screen-zone.active.delete {
      background: rgba(127, 29, 29, 0.34);
      border-color: rgba(239, 68, 68, 0.75);
      color: #fee2e2;
    }

    .drag-screen-zone strong {
      font-size: 22px;
      font-weight: 800;
    }

    .drag-screen-icon {
      font-size: 34px;
      line-height: 1;
      opacity: 0.92;
    }

    .drag-screen-zone .small {
      font-size: 13px;
      color: inherit;
      opacity: 0.92;
    }

    .trash-dropzone.active {
      background: rgba(239, 68, 68, 0.14);
      border-color: rgba(239, 68, 68, 0.75);
      box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.18);
      color: #fee2e2;
    }

    .trash-icon,
    .trash-row-icon {
      line-height: 1;
      font-size: 15px;
      width: 16px;
      height: 16px;
      display: inline-block;
      flex: 0 0 auto;
    }

    .trash-cell {
      width: 44px;
      text-align: center;
      color: var(--muted, #94a3b8);
    }

    .trash-drag-button {
      cursor: grab;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px dashed rgba(239, 68, 68, 0.35);
      background: rgba(127, 29, 29, 0.12);
      color: #fca5a5;
      border-radius: 10px;
      padding: 6px 8px;
      line-height: 1;
      font-size: 15px;
      touch-action: none;
      user-select: none;
    }

    .trash-drag-button:active {
      cursor: grabbing;
    }

    .cell-error input,
    .cell-error select {
      border-color: rgba(239, 68, 68, 0.9);
      box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.22);
      background: rgba(127, 29, 29, 0.12);
    }

    .input-error {
      border-color: rgba(239, 68, 68, 0.9) !important;
      box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.22);
      background: rgba(127, 29, 29, 0.12) !important;
    }

    .error-box {
      border: 1px solid rgba(239, 68, 68, 0.28);
      background: rgba(127, 29, 29, 0.12);
      color: #fecaca;
      border-radius: 14px;
      padding: 12px 14px;
      margin-bottom: 12px;
    }

    .error-box strong {
      display: block;
      margin-bottom: 4px;
      color: #fee2e2;
    }

    .error-box ul {
      margin: 8px 0 0;
      padding-left: 18px;
    }

    .error-box li + li {
      margin-top: 4px;
    }

    .error-section {
      margin-bottom: 16px;
    }

    .persistent-error-box {
      margin-bottom: 0;
    }

    .error-toggle-btn {
      width: 100%;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      border: 0;
      background: transparent;
      color: inherit;
      padding: 12px 14px;
      cursor: pointer;
      font-weight: 700;
      text-align: left;
    }

    .collapsible-error-box {
      padding: 0;
      overflow: hidden;
    }

    .collapsible-error-box .small,
    .collapsible-error-box ul,
    .collapsible-error-box .history-head {
      padding-left: 14px;
      padding-right: 14px;
    }

    .collapsible-error-box ul {
      padding-bottom: 12px;
    }

    .history-box {
      background: rgba(71, 85, 105, 0.18);
      border-color: rgba(148, 163, 184, 0.24);
      color: #e2e8f0;
    }

    .history-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 8px;
    }

    .history-clear-btn {
      border: 1px solid rgba(148, 163, 184, 0.28);
      background: rgba(15, 23, 42, 0.35);
      color: #e2e8f0;
      border-radius: 10px;
      padding: 6px 10px;
      cursor: pointer;
      font-weight: 600;
    }

    .history-list {
      display: grid;
      gap: 10px;
    }

    .history-list > li {
      border-top: 1px solid rgba(148, 163, 184, 0.2);
      padding-top: 10px;
    }

    .history-list > li:first-child {
      border-top: 0;
      padding-top: 0;
    }

    .history-ts {
      font-size: 12px;
      color: #cbd5e1;
      margin-bottom: 6px;
      font-weight: 700;
    }

    .tab-btn {
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      min-width: 180px;
    }

    .tab-btn-warning {
      border-color: rgba(239, 68, 68, 0.26);
    }

    .tab-alert-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #ef4444;
      box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.14);
      flex: 0 0 auto;
    }

    .plc-warning-banner {
      border-color: rgba(239, 68, 68, 0.32);
      background: rgba(127, 29, 29, 0.22);
      color: #fecaca;
    }

    .plc-warning-banner strong {
      display: block;
      margin-bottom: 4px;
      color: #fca5a5;
    }

    .tab-status {
      font-size: 11px;
      font-weight: 700;
      padding: 4px 8px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.16);
      color: #cbd5e1;
      white-space: nowrap;
    }

    .tab-status-ok {
      background: rgba(34, 197, 94, 0.18);
      color: #86efac;
    }

    .tab-status-ko {
      background: rgba(239, 68, 68, 0.18);
      color: #fca5a5;
    }

    .tab-status-unknown {
      background: rgba(148, 163, 184, 0.16);
      color: #cbd5e1;
    }
  `],
})
export class ConfigPageComponent {
  private static readonly DRAG_SCREEN_EDGE_RATIO = 0.22;
  private readonly configErrorHistoryKey = 'config_error_history';
  private readonly configErrorHistoryTtlMs = 24 * 60 * 60 * 1000;
  private dragResetTimer: ReturnType<typeof setTimeout> | null = null;
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly toast = inject(ToastService);

  readonly addingPlc = signal(false);
  readonly configErrors = signal<string[]>([]);
  readonly configErrorHistory = signal<ConfigErrorEntry[]>(this.loadConfigErrorHistory());
  readonly configErrorHistoryOpen = signal(false);
  readonly config = signal<ConfigPayload>({
    auth: { enabled: true },
    plcs: [],
    machines: [],
  });

  readonly dataTypes: PlcDataType[] = ['UINT16', 'INT16', 'UINT32', 'INT32', 'REAL', 'LREAL', 'BOOL_BIT'];
  readonly modbusDataTypes: PlcDataType[] = ['UINT16', 'INT16', 'UINT32', 'INT32', 'REAL', 'LREAL', 'BOOL_BIT'];
  readonly finsAreas: PlcArea[] = ['CIO', 'WR', 'HR', 'DM'];
  readonly accessModes: PlcAccess[] = ['R', 'W', 'RW'];
  readonly plcDetailsOpen = signal(true);
  readonly draggingFieldIndex = signal<number | null>(null);
  readonly dragOverFieldIndex = signal<number | null>(null);
  readonly dragDropPosition = signal<'before' | 'after' | null>(null);
  readonly dragMode = signal<'reorder' | 'delete' | null>(null);
  readonly selectedFields = signal<Set<PlcField>>(new Set());
  readonly pendingDeleteFields = signal<PlcField[]>([]);
  readonly dragTrashActive = signal(false);
  readonly dragDeleteActive = signal(false);
  readonly validationTick = signal(0);
  readonly validationState = computed<ValidationState>(() => {
    this.validationTick();
    return this.validateConfigState();
  });

  selectedTabIndex = 0;
  writeMap: Record<string, string> = {};
  newPlc: PlcConfigRecord = this.createEmptyPlc();

  constructor() {
    void this.loadConfig();
  }

  get currentPlc(): PlcConfigRecord | undefined {
    if (!this.plcDetailsOpen()) return undefined;
    return this.config().plcs[this.selectedTabIndex];
  }

  readonly liveRows = computed<LiveRow[]>(() => {
    const plc = this.currentPlc;
    if (!plc) return [];
    const values = this.api.liveSnapshot()?.values || {};
    return (plc.dm_fields || []).map((field) => {
      const key = `${plc.id}.${field.name}`;
      const entry = values[key];
        return {
          key,
          name: field.name,
          type: field.data_type,
          dm: this.formatFieldAddress(field),
          nodeId: this.fieldNodeId(field),
          bit: field.bit ?? null,
          area: field.area ?? null,
          access: (field.access || 'R') as PlcAccess,
          value: this.formatLiveValue(field.data_type, entry?.value),
          canWrite: (field.access || 'R') !== 'R' && this.auth.canOperate(),
        };
      });
    });

  readonly currentStatus = computed(() => {
    const plcId = this.currentPlc?.id;
    return plcId ? this.api.liveSnapshot()?.plc_status?.[plcId] : undefined;
  });

  readonly draggingField = computed(() => {
    const index = this.draggingFieldIndex();
    if (index === null) return null;
    return this.currentFields()[index] || null;
  });

  readonly selectedFieldCount = computed(() => this.selectedFields().size);

  readonly allFieldsSelected = computed(() => {
    const fields = this.currentFields();
    return !!fields.length && fields.every((field) => this.selectedFields().has(field));
  });

  readonly connectionLocked = computed(() => {
    const plcId = String(this.currentPlc?.id || '').trim();
    if (!plcId) return false;
    const status = this.api.liveSnapshot()?.plc_status?.[plcId];
    return !!status?.debug_source_plc_id && status.debug_source_plc_id !== plcId;
  });

  currentFields(): PlcField[] {
    return this.currentPlc?.dm_fields || [];
  }

  currentValidationMessages(): string[] {
    const plc = this.currentPlc;
    if (!plc) return [];
    return this.validationState().messages.filter((message) => message.startsWith(`${plc.id}:`));
  }

  selectTab(index: number): void {
    if (this.selectedTabIndex === index) {
      this.plcDetailsOpen.update((open) => !open);
      return;
    }
    this.selectedTabIndex = index;
    this.selectedFields.set(new Set());
    this.pendingDeleteFields.set([]);
    this.plcDetailsOpen.set(true);
  }

  trackLiveRow(_index: number, row: LiveRow): string {
    return row.key;
  }

  onWriteInput(key: string, value: string): void {
    this.writeMap[key] = value;
  }

  async loadConfig(): Promise<void> {
    await this.loadConfigInternal(true);
  }

  private async loadConfigInternal(showToast: boolean, preferredPlcId?: string): Promise<void> {
    try {
      const payload = await this.api.getConfig();
      const normalized = structuredClone(payload);
      normalized.plcs = (normalized.plcs || []).map((plc) => this.normalizePlcRecord(plc));
      this.config.set(normalized);
      this.selectedFields.set(new Set());
      this.pendingDeleteFields.set([]);
      this.selectPlcById(preferredPlcId);
      this.ensureSelection();
      this.plcDetailsOpen.set(!!normalized.plcs?.length);
      this.touchValidation();
      if (showToast) {
        this.configErrors.set([]);
      }
      if (showToast) {
        this.toast.success('Configurazione caricata');
      }
    } catch (error) {
      const messages = this.parseConfigErrorMessages(error);
      this.configErrors.set(messages);
      this.pushConfigErrorHistory(messages);
      this.toast.error(messages[0] || this.readError(error));
    }
  }

  async saveConfig(): Promise<void> {
    const preferredPlcId = this.currentPlc?.id;
    try {
      this.touchValidation();
      if (this.validationState().messages.length) {
        this.toast.error('Correggi i conflitti DM evidenziati prima di salvare');
        return;
      }
      const payload = structuredClone(this.config());
      payload.plcs = payload.plcs.map((plc) => this.serializePlcForSave(plc));
      await this.api.saveConfig(payload);
      this.config.set(payload);
      this.selectPlcById(preferredPlcId);
      this.ensureSelection();
      this.configErrors.set([]);
      this.toast.success('Configurazione salvata');
    } catch (error) {
      const messages = this.parseConfigErrorMessages(error);
      this.configErrors.set(messages);
      this.pushConfigErrorHistory(messages);
      this.toast.error(messages[0] || this.readError(error), 5000);
      if (this.shouldReloadConfigAfterSaveError(messages)) {
        await this.loadConfigInternal(false, preferredPlcId);
      }
    }
  }

  startAddPlc(): void {
    this.newPlc = this.createEmptyPlc();
    this.addingPlc.set(true);
  }

  cancelAddPlc(): void {
    this.addingPlc.set(false);
  }

  async confirmAddPlc(): Promise<void> {
    const plc = structuredClone(this.newPlc);
    plc.id = String(plc.id || '').trim();

    if (!plc.id) {
      this.toast.error('Inserisci un ID PLC valido');
      return;
    }

    if (this.isPlcIdAlreadyUsed(plc.id)) {
      this.toast.error('Esiste già un PLC con questo ID');
      return;
    }

    this.config.update((cfg) => ({ ...cfg, plcs: [...cfg.plcs, plc] }));
    this.selectedTabIndex = this.config().plcs.length - 1;
    this.plcDetailsOpen.set(true);
    this.addingPlc.set(false);
    this.touchValidation();
    await this.saveConfig();
  }

  async removeCurrentPlc(): Promise<void> {
    if (!this.currentPlc) return;
    const currentId = this.currentPlc.id;

    this.config.update((cfg) => ({
      ...cfg,
      plcs: cfg.plcs.filter((_, index) => index !== this.selectedTabIndex),
    }));

    this.ensureSelection();
    this.touchValidation();
    await this.saveConfig();
  }

  addField(): void {
    if (!this.currentPlc) return;
    this.currentPlc.dm_fields.push({
      name: `Field${this.currentPlc.dm_fields.length + 1}`,
      dm: 0,
      data_type: 'UINT16',
      bit: null,
      area: null,
      access: 'R',
      word_order: 'LOW_HIGH',
      is_default: false,
    });
    this.touchValidation();
  }

  removeField(index: number): void {
    this.currentFields().splice(index, 1);
    this.touchValidation();
  }

  private removeFields(fieldsToRemove: PlcField[]): void {
    if (!this.currentPlc || !fieldsToRemove.length) return;
    const removeSet = new Set(fieldsToRemove);
    this.currentPlc.dm_fields = this.currentFields().filter((field) => !removeSet.has(field));
    this.selectedFields.update((selected) => {
      const next = new Set(selected);
      fieldsToRemove.forEach((field) => next.delete(field));
      return next;
    });
    this.touchValidation();
  }

  isFieldSelected(field: PlcField): boolean {
    return this.selectedFields().has(field);
  }

  toggleFieldSelection(field: PlcField, checked: boolean): void {
    this.selectedFields.update((selected) => {
      const next = new Set(selected);
      if (checked) {
        next.add(field);
      } else {
        next.delete(field);
      }
      return next;
    });
  }

  toggleAllFieldsSelection(checked: boolean): void {
    if (!checked) {
      this.selectedFields.set(new Set());
      return;
    }
    this.selectedFields.set(new Set(this.currentFields()));
  }

  requestFieldDelete(index: number): void {
    const field = this.currentFields()[index];
    if (!field) return;
    this.pendingDeleteFields.set([field]);
  }

  requestSelectedFieldsDelete(): void {
    const fields = this.currentFields().filter((field) => this.selectedFields().has(field));
    if (!fields.length) return;
    this.pendingDeleteFields.set(fields);
  }

  cancelPendingDelete(): void {
    this.pendingDeleteFields.set([]);
  }

  confirmPendingDelete(): void {
    const fields = this.pendingDeleteFields();
    this.pendingDeleteFields.set([]);
    this.removeFields(fields);
  }

  private finalizeDragState(): void {
    if (this.dragResetTimer) {
      clearTimeout(this.dragResetTimer);
      this.dragResetTimer = null;
    }
    this.draggingFieldIndex.set(null);
    this.dragDropPosition.set(null);
    this.dragMode.set(null);
    this.dragOverFieldIndex.set(null);
    this.dragTrashActive.set(false);
    this.dragDeleteActive.set(false);
  }

  onFieldDragStart(event: DragEvent, index: number, mode: 'reorder' | 'delete'): void {
    if (this.dragResetTimer) {
      clearTimeout(this.dragResetTimer);
      this.dragResetTimer = null;
    }
    this.draggingFieldIndex.set(index);
    this.dragMode.set(mode);
    this.dragOverFieldIndex.set(null);
    this.dragDropPosition.set(null);
    this.dragTrashActive.set(false);
    this.dragDeleteActive.set(false);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = mode === 'delete' ? 'copyMove' : 'move';
      event.dataTransfer.setData('text/plain', String(index));
    }
  }

  onDeletePointerStart(event: PointerEvent, index: number): void {
    event.preventDefault();
    if (this.dragResetTimer) {
      clearTimeout(this.dragResetTimer);
      this.dragResetTimer = null;
    }
    this.draggingFieldIndex.set(index);
    this.dragMode.set('delete');
    this.dragOverFieldIndex.set(null);
    this.dragDropPosition.set(null);
    this.dragTrashActive.set(false);
    this.dragDeleteActive.set(false);
  }

  onFieldDragOver(event: DragEvent, index: number): void {
    if (this.dragMode() !== 'reorder') return;
    event.preventDefault();
    const currentTarget = event.currentTarget as HTMLElement | null;
    const rect = currentTarget?.getBoundingClientRect();
    const position = rect && event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
    this.dragOverFieldIndex.set(index);
    this.dragDropPosition.set(position);
    this.dragTrashActive.set(false);
    this.dragDeleteActive.set(false);
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
  }

  onFieldDragLeave(index: number): void {
    if (this.dragOverFieldIndex() === index) {
      this.dragOverFieldIndex.set(null);
      this.dragDropPosition.set(null);
    }
  }

  onFieldDrop(event: DragEvent, targetIndex: number): void {
    if (this.dragMode() !== 'reorder') return;
    event.preventDefault();
    const sourceIndex = this.draggingFieldIndex();
    const dropPosition = this.dragDropPosition();
    this.finalizeDragState();
    if (sourceIndex === null || sourceIndex === targetIndex) return;
    const fields = this.currentFields();
    if (!fields.length) return;
    const [moved] = fields.splice(sourceIndex, 1);
    let insertIndex = targetIndex;
    if (sourceIndex < targetIndex) {
      insertIndex -= 1;
    }
    if (dropPosition === 'after') {
      insertIndex += 1;
    }
    insertIndex = Math.max(0, Math.min(fields.length, insertIndex));
    fields.splice(insertIndex, 0, moved);
    this.touchValidation();
  }

  onFieldDragEnd(): void {
    if (this.dragResetTimer) {
      clearTimeout(this.dragResetTimer);
    }
    this.dragResetTimer = setTimeout(() => this.finalizeDragState(), 40);
  }

  @HostListener('window:dragover', ['$event'])
  onWindowDragOver(event: DragEvent): void {
    if (this.dragMode() !== 'delete') return;
    if (this.draggingFieldIndex() === null) return;
    const width = window.innerWidth || 0;
    if (!width) return;
    const clientX = Number(event.clientX || 0);
    const edge = width * ConfigPageComponent.DRAG_SCREEN_EDGE_RATIO;

    if (clientX >= width - edge) {
      event.preventDefault();
      this.dragOverFieldIndex.set(null);
      this.dragDropPosition.set(null);
      this.dragDeleteActive.set(true);
      return;
    }

    this.dragDropPosition.set(null);
    this.dragDeleteActive.set(false);
  }

  @HostListener('window:pointermove', ['$event'])
  onWindowPointerMove(event: PointerEvent): void {
    if (this.dragMode() !== 'delete') return;
    if (this.draggingFieldIndex() === null) return;
    const width = window.innerWidth || 0;
    if (!width) return;
    const edge = width * ConfigPageComponent.DRAG_SCREEN_EDGE_RATIO;

    if (event.clientX >= width - edge) {
      this.dragOverFieldIndex.set(null);
      this.dragDropPosition.set(null);
      this.dragDeleteActive.set(true);
      return;
    }

    this.dragDropPosition.set(null);
    this.dragDeleteActive.set(false);
  }

  @HostListener('window:drop', ['$event'])
  onWindowDrop(event: DragEvent): void {
    if (this.dragMode() !== 'delete') return;
    const sourceIndex = this.draggingFieldIndex();
    if (sourceIndex === null) return;

    const width = window.innerWidth || 0;
    const clientX = Number(event.clientX || 0);
    const edge = width * ConfigPageComponent.DRAG_SCREEN_EDGE_RATIO;

    if (clientX <= edge) {
      event.preventDefault();
      this.finalizeDragState();
      return;
    }

    if (clientX >= width - edge) {
      event.preventDefault();
      this.finalizeDragState();
      this.requestFieldDelete(sourceIndex);
    }
  }

  @HostListener('window:pointerup', ['$event'])
  onWindowPointerUp(event: PointerEvent): void {
    if (this.dragMode() !== 'delete') return;
    const sourceIndex = this.draggingFieldIndex();
    if (sourceIndex === null) return;

    const width = window.innerWidth || 0;
    const edge = width * ConfigPageComponent.DRAG_SCREEN_EDGE_RATIO;

    if (event.clientX >= width - edge) {
      this.requestFieldDelete(sourceIndex);
    }

    this.finalizeDragState();
  }

  onTrashDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragTrashActive.set(true);
    this.dragOverFieldIndex.set(null);
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
  }

  onTrashDragLeave(): void {
    this.dragTrashActive.set(false);
  }

  onTrashDrop(event: DragEvent): void {
    event.preventDefault();
    const sourceIndex = this.draggingFieldIndex();
    this.finalizeDragState();
    if (sourceIndex === null) return;
    this.requestFieldDelete(sourceIndex);
  }

  onTypeChange(field: PlcField): void {
    if (field.data_type === 'BOOL_BIT') {
      if (this.isCurrentPlcModbus()) {
        field.area = 'COIL';
        field.bit = null;
      } else {
        field.bit = field.bit ?? 0;
        field.area = field.area || 'CIO';
      }
      field.word_order = null;
      this.touchValidation();
      return;
    }
    field.bit = null;
    field.area = null;
    field.word_order = field.word_order || 'LOW_HIGH';
    this.touchValidation();
  }

  onAreaChange(field: PlcField): void {
    if (field.data_type === 'BOOL_BIT' && this.isCurrentPlcModbus() && (field.area || 'COIL') === 'COIL') {
      field.bit = null;
    } else if (field.data_type === 'BOOL_BIT') {
      field.bit = field.bit ?? 0;
    }
    this.touchValidation();
  }

  normalizeCurrentIds(): void {
    if (!this.currentPlc) return;
    this.currentPlc.id = String(this.currentPlc.id || '').trim();
    this.touchValidation();
  }

  async write(row: LiveRow): Promise<void> {
    const plcId = this.currentPlc?.id;
    if (!plcId) return;

    try {
      const value = this.writeMap[row.key] ?? '';
      await this.api.writeValue(plcId, row.name, String(value));
      this.toast.success(`Scrittura inviata su ${plcId}.${row.name}`);
    } catch (error) {
      this.toast.error(this.readError(error));
    }
  }

  async writeBool(row: LiveRow, on: boolean): Promise<void> {
    const plcId = this.currentPlc?.id;
    if (!plcId) return;

    try {
      await this.api.writeValue(plcId, row.name, on ? '1' : '0');
      this.toast.success(`Scrittura inviata su ${plcId}.${row.name}: ${on ? 'ON' : 'OFF'}`);
    } catch (error) {
      this.toast.error(this.readError(error));
    }
  }

  private ensureSelection(): void {
    const total = this.config().plcs.length;
    if (!total) {
      this.selectedTabIndex = 0;
      return;
    }
    if (this.selectedTabIndex < 0) this.selectedTabIndex = 0;
    if (this.selectedTabIndex > total - 1) this.selectedTabIndex = total - 1;
  }

  private selectPlcById(plcId: string | undefined): void {
    const normalizedId = String(plcId || '').trim().toLowerCase();
    if (!normalizedId) return;
    const index = this.config().plcs.findIndex((plc) => String(plc.id || '').trim().toLowerCase() === normalizedId);
    if (index >= 0) {
      this.selectedTabIndex = index;
    }
  }

  private isPlcIdAlreadyUsed(plcId: string | undefined): boolean {
    const normalizedId = String(plcId || '').trim().toLowerCase();
    if (!normalizedId) return false;
    return this.config().plcs.some((plc) => String(plc.id || '').trim().toLowerCase() === normalizedId);
  }

  plcStatus(plcId: string | undefined): { ok: boolean; error?: string | null; warning?: string | null } | undefined {
    const id = String(plcId || '').trim();
    return id ? this.api.liveSnapshot()?.plc_status?.[id] : undefined;
  }

  plcStatusLabel(plcId: string | undefined): string {
    const status = this.plcStatus(plcId);
    if (!status) return 'Nessun dato';
    return status.ok ? 'Connesso' : 'Disconnesso';
  }

  hasPlcWarning(plcId: string | undefined): boolean {
    return !!this.plcStatus(plcId)?.warning;
  }

  plcWarningText(plcId: string | undefined): string {
    return String(this.plcStatus(plcId)?.warning || '').trim();
  }

  currentStatusText(): string {
    const plc = this.currentPlc;
    const status = this.currentStatus();
    if (!status) return 'nessun dato';
    const protocol = String(plc?.protocol || 'FINS').replace('_', ' ');
    if (status.ok) {
      return status.warning ? `${protocol} OK · ${status.warning}` : `${protocol} OK`;
    }
    return `KO: ${status.error || 'errore'}`;
  }

  isNewPlcModbus(): boolean {
    return this.newPlc.protocol === 'MODBUS_TCP';
  }

  isNewPlcFins(): boolean {
    return this.newPlc.protocol === 'FINS';
  }

  isNewPlcOpcUa(): boolean {
    return this.newPlc.protocol === 'OPC_UA';
  }

  normalizedNewPlcId(): string {
    return String(this.newPlc.id || '').trim();
  }

  newPlcIdConflict(): boolean {
    return this.isPlcIdAlreadyUsed(this.newPlc.id);
  }

  isCurrentPlcModbus(): boolean {
    return this.currentPlc?.protocol === 'MODBUS_TCP';
  }

  isCurrentPlcFins(): boolean {
    return this.currentPlc?.protocol === 'FINS';
  }

  isCurrentPlcOpcUa(): boolean {
    return this.currentPlc?.protocol === 'OPC_UA';
  }

  isBoolDataType(type: PlcDataType | string | null | undefined): boolean {
    return String(type || '').toUpperCase() === 'BOOL_BIT';
  }

  availableDataTypes(): PlcDataType[] {
    return this.isCurrentPlcModbus() ? this.modbusDataTypes : this.dataTypes;
  }

  dataTypeLabel(type: PlcDataType | string | null | undefined): string {
    if (this.isCurrentPlcModbus() && this.isBoolDataType(type)) return 'BOOL';
    return String(type || '');
  }

  formatLiveValue(type: PlcDataType | string | null | undefined, value: unknown): string {
    if (value === undefined || value === null) return '';
    const normalizedType = String(type || '').toUpperCase();
    if ((normalizedType === 'REAL' || normalizedType === 'LREAL') && typeof value === 'number' && Number.isFinite(value)) {
      return value.toFixed(2);
    }
    return String(value);
  }

  registerColumnLabel(): string {
    if (this.isCurrentPlcOpcUa()) return 'NodeId';
    return this.isCurrentPlcModbus() ? 'Register' : 'DM';
  }

  configTableColspan(): number {
    return 10;
  }

  liveTableColspan(): number {
    return 7;
  }

  modbusAreaLabel(field: PlcField): string {
    if (this.isCurrentPlcOpcUa()) return '-';
    if (!this.isCurrentPlcModbus()) return String(field.area || '-');
    return this.isBoolDataType(field.data_type) ? 'COIL' : 'REGISTER';
  }

  liveAreaLabel(row: LiveRow): string {
    if (this.isCurrentPlcOpcUa()) return '-';
    if (!this.isCurrentPlcModbus()) return String(row.area || '-');
    return this.isBoolDataType(row.type) ? 'COIL' : 'REGISTER';
  }

  liveBitLabel(row: LiveRow): string {
    if (this.isCurrentPlcModbus() || this.isCurrentPlcOpcUa()) return '-';
    return row.bit === null || row.bit === undefined ? '-' : String(row.bit);
  }

  onProtocolChange(plc: PlcConfigRecord | undefined): void {
    if (!plc) return;
    plc.fins = plc.fins || {
      plc_ip: '',
      plc_node: 200,
      plc_port: 9600,
      local_node: 201,
    };
    plc.modbus = plc.modbus || {
      plc_ip: '',
      plc_port: 502,
      unit_id: 1,
    };
    plc.opcua = plc.opcua || {
      endpoint_url: '',
      security_mode: 'None',
      security_policy: 'None',
      username: '',
      password: '',
      session_timeout_ms: 60000,
    };

    if (plc.protocol === 'MODBUS_TCP') {
      plc.modbus.plc_port = Number(plc.modbus.plc_port || 502);
    } else if (plc.protocol === 'FINS') {
      plc.fins.plc_port = Number(plc.fins.plc_port || 9600);
      plc.fins.plc_node = Number(plc.fins.plc_node || 200);
      plc.fins.local_node = Number(plc.fins.local_node || 201);
    } else {
      plc.opcua.session_timeout_ms = Number(plc.opcua.session_timeout_ms || 60000);
    }
    plc.dm_fields = (plc.dm_fields || []).map((field) => this.normalizeField(field, plc.protocol));
    this.touchValidation();
  }

  touchValidation(): void {
    this.validationTick.update((value) => value + 1);
  }

  hasFieldError(fieldIndex: number, column: FieldErrorColumn): boolean {
    const plc = this.currentPlc;
    if (!plc) return false;
    return this.validationState().cellErrors.has(this.cellErrorKey(plc.id, fieldIndex, column));
  }

  availableAreas(field: PlcField): PlcArea[] {
    if (this.isCurrentPlcOpcUa()) return [];
    if (field.data_type === 'BOOL_BIT' && this.isCurrentPlcModbus()) {
      return ['COIL'];
    }
    return this.finsAreas;
  }

  isBitEditable(field: PlcField): boolean {
    if (field.data_type !== 'BOOL_BIT') return false;
    if (this.isCurrentPlcOpcUa()) return false;
    return !(this.isCurrentPlcModbus() && (field.area || 'COIL') === 'COIL');
  }

  private normalizeField(field: PlcField, protocol: PlcConfigRecord['protocol']): PlcField {
    const isBool = field.data_type === 'BOOL_BIT';
    const isModbus = protocol === 'MODBUS_TCP';
    const isOpcUa = protocol === 'OPC_UA';
    const boolArea = isModbus ? 'COIL' : ((field.area || 'CIO') as PlcArea);
    return {
      ...field,
      name: String(field.name || '').trim(),
      dm: Number(field.dm || 0),
      node_id: isOpcUa ? String(field.node_id || '').trim() : null,
      data_type: field.data_type || 'UINT16',
      bit: isOpcUa ? null : (isBool ? (boolArea === 'COIL' ? null : Number(field.bit ?? 0)) : null),
      area: isOpcUa ? null : (isBool ? boolArea : null),
      access: (field.access || 'R') as PlcAccess,
      word_order: isBool ? null : (field.word_order || 'LOW_HIGH'),
      is_default: !!field.is_default,
    };
  }

  private normalizePlcRecord(plc: PlcConfigRecord): PlcConfigRecord {
    const protocol =
      plc.protocol === 'MODBUS_TCP'
        ? 'MODBUS_TCP'
        : plc.protocol === 'OPC_UA'
          ? 'OPC_UA'
          : 'FINS';
    const normalized: PlcConfigRecord = {
      ...plc,
      id: String(plc.id || '').trim(),
      protocol,
      fins: plc.fins || {
        plc_ip: '',
        plc_node: 200,
        plc_port: 9600,
        local_node: 201,
      },
      modbus: plc.modbus || {
        plc_ip: '',
        plc_port: 502,
        unit_id: 1,
      },
      opcua: plc.opcua || {
        endpoint_url: '',
        security_mode: 'None',
        security_policy: 'None',
        username: '',
        password: '',
        session_timeout_ms: 60000,
      },
      dm_fields: (plc.dm_fields || []).map((field) => this.normalizeField(field, protocol)),
    };
    this.onProtocolChange(normalized);
    return normalized;
  }

  private serializePlcForSave(plc: PlcConfigRecord): PlcConfigRecord {
    const normalized = this.normalizePlcRecord(plc);
    if (normalized.protocol === 'MODBUS_TCP') {
      return {
        ...normalized,
        fins: null,
        opcua: null,
        modbus: normalized.modbus || {
          plc_ip: '',
          plc_port: 502,
          unit_id: 1,
        },
      };
    }

    if (normalized.protocol === 'OPC_UA') {
      return {
        ...normalized,
        fins: null,
        modbus: null,
        opcua: normalized.opcua || {
          endpoint_url: '',
          security_mode: 'None',
          security_policy: 'None',
          username: '',
          password: '',
          session_timeout_ms: 60000,
        },
      };
    }

    return {
      ...normalized,
      fins: normalized.fins || {
        plc_ip: '',
        plc_node: 200,
        plc_port: 9600,
        local_node: 201,
      },
      modbus: null,
      opcua: null,
    };
  }

  private createEmptyPlc(): PlcConfigRecord {
    return {
      id: '',
      protocol: 'FINS',
      fins: {
        plc_ip: '',
        plc_node: 200,
        plc_port: 9600,
        local_node: 201,
      },
      modbus: {
        plc_ip: '',
        plc_port: 502,
        unit_id: 1,
      },
      opcua: {
        endpoint_url: '',
        security_mode: 'None',
        security_policy: 'None',
        username: '',
        password: '',
        session_timeout_ms: 60000,
      },
      dm_fields: this.defaultDmFields(),
    };
  }

  private defaultDmFields(): PlcField[] {
    return [
      { name: 'TCM', dm: 200, data_type: 'REAL', access: 'R', word_order: 'LOW_HIGH', bit: null, area: null, is_default: true },
      { name: 'GoodCount', dm: 210, data_type: 'UINT32', access: 'R', word_order: 'LOW_HIGH', bit: null, area: null, is_default: true },
      { name: 'ScrapCount', dm: 212, data_type: 'UINT32', access: 'R', word_order: 'LOW_HIGH', bit: null, area: null, is_default: true },
    ];
  }

  private validateConfigState(): ValidationState {
    const messages: string[] = [];
    const cellErrors = new Set<string>();

    for (const plc of this.config().plcs || []) {
      const plcId = String(plc.id || '').trim() || 'PLC';
      const fields = plc.dm_fields || [];
      const isModbus = plc.protocol === 'MODBUS_TCP';
      const isOpcUa = plc.protocol === 'OPC_UA';
      const addressLabel = isOpcUa ? 'NodeId' : (isModbus ? 'Register' : 'DM');
      const nameOcc = new Map<string, number>();
      const wordOcc = new Map<string, number>();
      const boolOcc = new Map<string, number>();
      fields.forEach((field, index) => {
        const name = String(field.name || '').trim();
        const lowerName = name.toLowerCase();
        const dataType = String(field.data_type || 'UINT16').toUpperCase();
        const dm = Number(field.dm);
        const nodeId = String(field.node_id || '').trim();

        if (!name) {
          messages.push(`${plcId}: nome vuoto (riga ${index + 1})`);
          cellErrors.add(this.cellErrorKey(plcId, index, 'name'));
        } else if (nameOcc.has(lowerName)) {
          const other = nameOcc.get(lowerName)!;
          messages.push(`${plcId}: NOME DUPLICATO "${name}" (righe ${other + 1} e ${index + 1})`);
          cellErrors.add(this.cellErrorKey(plcId, other, 'name'));
          cellErrors.add(this.cellErrorKey(plcId, index, 'name'));
        } else {
          nameOcc.set(lowerName, index);
        }

        if (isOpcUa) {
          if (!nodeId) {
            messages.push(`${plcId}: NodeId mancante per "${name || 'riga ' + (index + 1)}"`);
            cellErrors.add(this.cellErrorKey(plcId, index, 'dm'));
            return;
          }

          const nodeKey = `${dataType}|${nodeId.toLowerCase()}`;
          if (wordOcc.has(nodeKey)) {
            const other = wordOcc.get(nodeKey)!;
            messages.push(`${plcId}: NodeId duplicato ${nodeId} (righe ${other + 1} e ${index + 1})`);
            cellErrors.add(this.cellErrorKey(plcId, other, 'dm'));
            cellErrors.add(this.cellErrorKey(plcId, index, 'dm'));
          } else {
            wordOcc.set(nodeKey, index);
          }
          return;
        }

        if (!Number.isFinite(dm)) {
          messages.push(`${plcId}: ${addressLabel} non valido per "${name || 'riga ' + (index + 1)}"`);
          cellErrors.add(this.cellErrorKey(plcId, index, 'dm'));
          return;
        }

        if (dataType === 'BOOL_BIT') {
          const area = String(field.area || (isModbus ? 'COIL' : 'CIO')).toUpperCase();
          const bit = area === 'COIL' ? 0 : Number(field.bit);

          if (area !== 'COIL' && (!Number.isFinite(bit) || bit < 0 || bit > 15)) {
            messages.push(`${plcId}: bit non valido per "${name || 'riga ' + (index + 1)}" (0..15)`);
            cellErrors.add(this.cellErrorKey(plcId, index, 'bit'));
          }

          const boolKey = `${area}|${dm}|${bit}`;
          if (boolOcc.has(boolKey)) {
            const other = boolOcc.get(boolKey)!;
            const boolAddress = area === 'COIL' ? `${addressLabel}${dm}` : `${area} ${addressLabel}${dm}.${bit}`;
            messages.push(`${plcId}: DUPLICATO BOOL ${boolAddress} (righe ${other + 1} e ${index + 1})`);
            for (const rowIndex of [other, index]) {
              cellErrors.add(this.cellErrorKey(plcId, rowIndex, 'area'));
              cellErrors.add(this.cellErrorKey(plcId, rowIndex, 'dm'));
              if (area !== 'COIL') {
                cellErrors.add(this.cellErrorKey(plcId, rowIndex, 'bit'));
              }
            }
          } else {
            boolOcc.set(boolKey, index);
          }
          return;
        }

        for (let word = dm; word < dm + this.dtWordSpan(dataType); word += 1) {
          const wordKey = `DM|${word}`;
          if (wordOcc.has(wordKey)) {
            const other = wordOcc.get(wordKey)!;
            messages.push(`${plcId}: SOVRAPPOSIZIONE ${addressLabel}${word} (righe ${other + 1} e ${index + 1})`);
            cellErrors.add(this.cellErrorKey(plcId, other, 'dm'));
            cellErrors.add(this.cellErrorKey(plcId, index, 'dm'));
          } else {
            wordOcc.set(wordKey, index);
          }
        }
      });
    }

    return { messages, cellErrors };
  }

  private dtWordSpan(dataType: string): number {
    if (dataType === 'LREAL') return 4;
    if (dataType === 'UINT32' || dataType === 'INT32' || dataType === 'REAL') return 2;
    return 1;
  }

  private fieldNodeId(field: PlcField): string | null {
    const nodeId = String(field.node_id || '').trim();
    return nodeId || null;
  }

  private formatFieldAddress(field: PlcField): string {
    if (this.currentPlc?.protocol === 'OPC_UA') {
      return this.fieldNodeId(field) || '-';
    }
    return String(Number(field.dm || 0));
  }

  fieldAddressLabel(field: PlcField): string {
    if (this.currentPlc?.protocol === 'OPC_UA') {
      return `${this.registerColumnLabel()} ${this.fieldNodeId(field) || '-'}`;
    }
    return `${this.registerColumnLabel()} ${Number(field.dm || 0)}`;
  }

  private cellErrorKey(plcId: string, fieldIndex: number, column: FieldErrorColumn): string {
    return `${plcId}:${fieldIndex}:${column}`;
  }

  private readError(error: unknown): string {
    const detail = (error as { error?: { detail?: string } })?.error?.detail;
    return detail || (error instanceof Error ? error.message : 'Operazione non riuscita');
  }

  private parseConfigErrorMessages(error: unknown): string[] {
    const detail = this.readError(error);
    return detail
      .split(/\s*;\s*/g)
      .map((message) => message.trim())
      .filter(Boolean);
  }

  private shouldReloadConfigAfterSaveError(messages: string[]): boolean {
    const text = messages.join(' | ').toLowerCase();
    if (!text) return false;

    return (
      text.includes('variabile') ||
      text.includes('dm sovrapposto') ||
      text.includes('bool duplicato') ||
      text.includes('nome variabile duplicato') ||
      text.includes('non eliminabile')
    );
  }

  clearConfigErrorHistory(): void {
    this.configErrorHistory.set([]);
    localStorage.removeItem(this.configErrorHistoryKey);
  }

  toggleConfigErrorHistory(): void {
    this.configErrorHistoryOpen.update((open) => !open);
  }

  private loadConfigErrorHistory(): ConfigErrorEntry[] {
    try {
      const raw = localStorage.getItem(this.configErrorHistoryKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const now = Date.now();
      const entries = parsed
        .filter((entry) => entry && Array.isArray(entry.messages))
        .map((entry) => ({
          ts: String(entry.ts || ''),
          tsMs: Number(entry.tsMs || 0),
          messages: entry.messages.map((message: unknown) => String(message || '')).filter(Boolean),
        }))
        .filter((entry) => entry.ts && entry.tsMs > 0 && entry.messages.length)
        .filter((entry) => now - entry.tsMs <= this.configErrorHistoryTtlMs);
      localStorage.setItem(this.configErrorHistoryKey, JSON.stringify(entries));
      return entries;
    } catch {
      return [];
    }
  }

  private pushConfigErrorHistory(messages: string[]): void {
    if (!messages.length) return;
    const now = Date.now();
    const entry: ConfigErrorEntry = {
      ts: new Date(now).toLocaleString('it-IT'),
      tsMs: now,
      messages,
    };
    const next = [entry, ...this.configErrorHistory()]
      .filter((item) => now - item.tsMs <= this.configErrorHistoryTtlMs)
      .slice(0, 20);
    this.configErrorHistory.set(next);
    localStorage.setItem(this.configErrorHistoryKey, JSON.stringify(next));
  }
}
