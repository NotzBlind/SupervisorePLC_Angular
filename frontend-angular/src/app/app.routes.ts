import { Routes } from '@angular/router';
import { HomePageComponent } from './pages/home-page.component';
import { ConfigPageComponent } from './pages/config-page.component';
import { MachinesPageComponent } from './pages/machines-page.component';
import { UsersPageComponent } from './pages/users-page.component';
import { LogsPageComponent } from './pages/logs-page.component';
import { PreventivePageComponent } from './pages/preventive-page.component';
import { ShiftsPageComponent } from './pages/shifts-page.component';
import { ChatPageComponent } from './pages/chat-page.component';
import { SettingsPageComponent } from './pages/settings-page.component';
import { HistoryPageComponent } from './pages/history-page.component';

export const routes: Routes = [
  { path: '', component: HomePageComponent },
  { path: 'config', component: ConfigPageComponent },
  { path: 'machines', component: MachinesPageComponent },
  { path: 'users', component: UsersPageComponent },
  { path: 'logs', component: LogsPageComponent },
  { path: 'chat', component: ChatPageComponent },
  { path: 'history', component: HistoryPageComponent },
  { path: 'preventive', component: PreventivePageComponent },
  { path: 'shifts', component: ShiftsPageComponent },
  { path: 'settings', component: SettingsPageComponent },
  { path: '**', redirectTo: '' },
];
