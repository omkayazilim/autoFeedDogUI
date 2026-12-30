import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, OnDestroy, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';

// MQTT.js CDN global tipi (tarayıcıda WSS bağlantısı için dinamik yüklenir)
interface MqttClientLike {
  on(event: string, cb: (...args: any[]) => void): void;
  subscribe(topic: string, cb?: (err: Error | null) => void): void;
  publish(topic: string, message: string, cb?: (err?: Error) => void): void;
  end(force?: boolean): void;
  connected?: boolean;
}

interface TelemetryData {
  olay: string;
  zaman: string;
  pil_v: number;
  pil_yuzde: number;
  besleme_ms: number;
  geri_ms: number;
  hiz: number;
  o1: string;
  o2: string;
  sicaklik_c: number;
  rssi: number;
}

interface LogEntry {
  id: number;
  timestamp: string;
  direction: 'in' | 'out' | 'sys' | 'err';
  topic: string;
  message: string;
}

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

declare global {
  interface Window {
    mqtt?: {
      connect(url: string, options?: Record<string, unknown>): MqttClientLike;
    };
  }
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet,CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.css'
})


export class App implements OnDestroy{
 
  protected readonly title = signal('autoDogFeedUIWiew');

    // Broker bağlantı ayarları (EMQX Cloud Serverless WSS)
  host = signal('i0640661.aka.eu-central-1.emqxsl.com');
  port = signal(8084);
  path = signal('/mqtt');
  username = signal('omka');
  password = signal('2096');
  topicLog = signal('mamalik/log');
  topicCmd = signal('mamalik/komut');

  showConfig = signal(true);
  connectionState = signal<ConnectionState>('disconnected');
  simulationMode = signal(true);

  // Canlı telemetri verisi
  telemetry = signal<TelemetryData>({
    olay: 'online',
    zaman: '2026-12-30 11:45:00',
    pil_v: 12.6,
    pil_yuzde: 95,
    besleme_ms: 60000,
    geri_ms: 1200,
    hiz: 220,
    o1: '08:30',
    o2: '18:30',
    sicaklik_c: 18.5,
    rssi: -62,
  });


    // Form girişleri
  o1Input = signal('08:30');
  o2Input = signal('18:30');
  msInput = signal(60000);
  gmsInput = signal(1200);
  speedInput = signal(220);
  calSecInput = signal(10);
  vkalInput = signal(1.0);
  rtcDateTimeInput = signal(this.formatDateTimeLocal(new Date()));
  rawCmdInput = signal('');

   // Log listesi
  logs = signal<LogEntry[]>([]);
  private nextLogId = 1;
  private client: MqttClientLike | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;

    // Hesaplanmış durum değerleri
  statusLabel = computed(() => {
    if (this.simulationMode()) return 'Simülasyon Aktif';
    switch (this.connectionState()) {
      case 'connected':
        return 'Bağlı';
      case 'connecting':
        return 'Bağlanıyor...';
      case 'error':
        return 'Hata';
      default:
        return 'Bağlı Değil';
    }
  });

  statusBadgeClass = computed(() => {
    if (this.simulationMode()) {
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
    }
    switch (this.connectionState()) {
      case 'connected':
        return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
      case 'connecting':
        return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
      case 'error':
        return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
      default:
        return 'border-slate-700 bg-slate-900 text-slate-400';
    }
  });

  statusDotClass = computed(() => {
    if (this.simulationMode()) return 'bg-amber-400 animate-pulse';
    switch (this.connectionState()) {
      case 'connected':
        return 'bg-emerald-400';
      case 'connecting':
        return 'bg-sky-400 animate-ping';
      case 'error':
        return 'bg-rose-400';
      default:
        return 'bg-slate-500';
    }
  });

  batteryBarClass = computed(() => {
    const pct = this.telemetry().pil_yuzde;
    if (pct >= 60) return 'bg-emerald-500';
    if (pct >= 30) return 'bg-amber-500';
    return 'bg-rose-500';
  });

  batteryBadgeClass = computed(() => {
    const pct = this.telemetry().pil_yuzde;
    if (pct >= 60) return 'bg-emerald-500/20 text-emerald-300';
    if (pct >= 30) return 'bg-amber-500/20 text-amber-300';
    return 'bg-rose-500/20 text-rose-300';
  });

  signalQuality = computed(() => {
    const rssi = this.telemetry().rssi;
    if (rssi >= -60) return 'Çok İyi';
    if (rssi >= -72) return 'İyi';
    if (rssi >= -82) return 'Orta';
    return 'Zayıf';
  });

  constructor() {
    this.addLog('sys', 'sistem', 'Simülasyon modu aktif. Gerçek cihaza bağlanmak için "Simülasyon"u kapatıp "Bağlan"a tıklayın.');
    this.startSimulationLoop();
  }

  ngOnDestroy(): void {
    this.stopSimulationLoop();
    this.disconnect();
  }
 private loadMqttLibrary(): Promise<void> {
    if (window.mqtt) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const existing = document.getElementById('mqtt-js-cdn') as HTMLScriptElement | null;
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('MQTT.js yüklenemedi.')));
        return;
      }
      const script = document.createElement('script');
      script.id = 'mqtt-js-cdn';
      script.src = 'https://unpkg.com/mqtt/dist/mqtt.min.js';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('MQTT.js CDN bağlantısı başarısız.'));
      document.head.appendChild(script);
    });
  }

  async connect(): Promise<void> {
    if (this.simulationMode()) {
      this.simulationMode.set(false);
      this.stopSimulationLoop();
    }
    this.disconnect();
    this.connectionState.set('connecting');

    const normalizedPath = this.path().startsWith('/') ? this.path() : `/${this.path()}`;
    const brokerUrl = `wss://${this.host().trim()}:${this.port()}${normalizedPath}`;
    const clientId = `mamalik_web_${Math.random().toString(16).slice(2, 10)}`;

    try {
      await this.loadMqttLibrary();
      if (!window.mqtt) {
        throw new Error('MQTT istemcisi başlatılamadı.');
      }

      this.addLog('sys', brokerUrl, `Bağlanılıyor... (clientId: ${clientId})`);

      const client = window.mqtt.connect(brokerUrl, {
        clientId,
        username: this.username(),
        password: this.password(),
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 5000,
      });

      this.client = client;

      client.on('connect', () => {
        this.connectionState.set('connected');
        this.addLog('sys', brokerUrl, 'EMQX Cloud bağlantısı kuruldu!');
        client.subscribe(this.topicLog(), (err) => {
          if (err) {
            this.addLog('err', this.topicLog(), `Abone olma hatası: ${err.message}`);
          } else {
            this.addLog('sys', this.topicLog(), `${this.topicLog()} topiğine abone olundu.`);
          }
        });
      });

      client.on('message', (topic: string, payload: Uint8Array) => {
        const text = new TextDecoder().decode(payload);
        this.addLog('in', topic, text);
        this.tryParseTelemetry(text);
      });

      client.on('error', (err: Error) => {
        this.connectionState.set('error');
        this.addLog('err', brokerUrl, `Bağlantı hatası: ${err?.message || 'Bilinmeyen hata'}`);
      });

      client.on('close', () => {
        if (this.connectionState() === 'connected' || this.connectionState() === 'connecting') {
          this.connectionState.set('disconnected');
          this.addLog('sys', brokerUrl, 'Bağlantı kapandı.');
        }
      });
    } catch (err) {
      this.connectionState.set('error');
      const msg = err instanceof Error ? err.message : 'Bilinmeyen hata';
      this.addLog('err', brokerUrl, msg);
    }
  }
   disconnect(): void {
    if (this.client) {
      try {
        this.client.end(true);
      } catch {
        // yoksay
      }
      this.client = null;
    }
    this.connectionState.set('disconnected');
  }

   private addLog(direction: LogEntry['direction'], topic: string, message: string): void {
    const now = new Date();
    const timestamp = `${this.pad(now.getHours())}:${this.pad(now.getMinutes())}:${this.pad(now.getSeconds())}`;
    const entry: LogEntry = {
      id: this.nextLogId++,
      timestamp,
      direction,
      topic,
      message,
    };
    this.logs.update((list) => [entry, ...list].slice(0, 120));
  }

  private startSimulationLoop(): void {
    this.stopSimulationLoop();
    this.simTimer = setInterval(() => {
      if (!this.simulationMode()) return;
      const now = new Date();
      const zaman = `${now.getFullYear()}-${this.pad(now.getMonth() + 1)}-${this.pad(now.getDate())} ${this.pad(now.getHours())}:${this.pad(now.getMinutes())}:${this.pad(now.getSeconds())}`;
      const mock: TelemetryData = {
        ...this.telemetry(),
        olay: 'online',
        zaman,
        rssi: -60 - Math.floor(Math.random() * 6),
        sicaklik_c: Number((18.2 + Math.random() * 0.6).toFixed(1)),
      };
      this.telemetry.set(mock);
      this.addLog('in', this.topicLog(), JSON.stringify(mock));
    }, 15000);
  }

  private stopSimulationLoop(): void {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

    private tryParseTelemetry(text: string): void {
    try {
      const parsed = JSON.parse(text) as Partial<TelemetryData>;
      if (parsed && typeof parsed === 'object' && ('pil_v' in parsed || 'zaman' in parsed)) {
        this.telemetry.update((curr) => ({
          ...curr,
          ...parsed,
        }));
      }
    } catch {
      // JSON dışı düz metin logları yoksay
    }
  }


   readValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  readNumber(event: Event, fallback: number): number {
    const n = Number((event.target as HTMLInputElement).value);
    return Number.isFinite(n) ? n : fallback;
  }

  clamp(val: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, val));
  }

  clampPercent(val: number): number {
    return this.clamp(val, 0, 100);
  }

  private pad(n: number): string {
    return n.toString().padStart(2, '0');
  }
private formatDateTimeLocal(d: Date): string {
    return `${d.getFullYear()}-${this.pad(d.getMonth() + 1)}-${this.pad(d.getDate())}T${this.pad(d.getHours())}:${this.pad(d.getMinutes())}:${this.pad(d.getSeconds())}`;
  }

   toggleSimulation(): void {
    const next = !this.simulationMode();
    this.simulationMode.set(next);
    if (next) {
      this.disconnect();
      this.startSimulationLoop();
      this.addLog('sys', 'simülasyon', 'Simülasyon modu açıldı. Komutlar sahte ESP32 cevabı üretir.');
    } else {
      this.stopSimulationLoop();
      this.addLog('sys', 'simülasyon', 'Simülasyon modu kapatıldı.');
    }
  }

    sendCommand(raw: string): void {
    const cmd = raw.trim();
    if (!cmd) return;

    if (this.simulationMode()) {
      this.addLog('out', this.topicCmd(), cmd);
      this.simulateEspResponse(cmd);
      return;
    }

    if (!this.client || this.connectionState() !== 'connected') {
      this.addLog('err', this.topicCmd(), `Komut gönderilemedi ("${cmd}"): Broker bağlı değil.`);
      return;
    }

    this.client.publish(this.topicCmd(), cmd, (err?: Error) => {
      if (err) {
        this.addLog('err', this.topicCmd(), `Yayın hatası: ${err.message}`);
      } else {
        this.addLog('out', this.topicCmd(), cmd);
      }
    });
  }

  sendMealTime(index: 1 | 2): void {
    const val = (index === 1 ? this.o1Input() : this.o2Input()).trim();
    if (!/^\d{2}:\d{2}$/.test(val)) {
      this.addLog('err', this.topicCmd(), `Geçersiz öğün saati formatı: ${val} (HH:MM olmalı)`);
      return;
    }
    this.sendCommand(`o${index} ${val}`);
  }

  private simulateEspResponse(cmd: string): void {
    const curr = { ...this.telemetry() };
    let olay = `komut:${cmd}`;

    if (cmd === 't' || cmd === 'besle') olay = 'manuel_mqtt_bitti';
    else if (cmd === 's') olay = 'manuel_mqtt_acil_durduruldu';
    else if (cmd === 'm') olay = 'manuel_log';
    else if (cmd.startsWith('o1 ')) curr.o1 = cmd.substring(3).trim();
    else if (cmd.startsWith('o2 ')) curr.o2 = cmd.substring(3).trim();
    else if (cmd.startsWith('ms ')) curr.besleme_ms = this.clamp(parseInt(cmd.substring(3), 10) || 60000, 1000, 180000);
    else if (cmd.startsWith('gms ')) curr.geri_ms = this.clamp(parseInt(cmd.substring(4), 10) || 1200, 0, 10000);
    else if (cmd.startsWith('h ')) curr.hiz = this.clamp(parseInt(cmd.substring(2), 10) || 220, 80, 255);
    else if (cmd.startsWith('a ') && cmd.length >= 21) curr.zaman = cmd.substring(2, 21);

    curr.olay = olay;
    setTimeout(() => {
      this.telemetry.set(curr);
      this.addLog('in', this.topicLog(), JSON.stringify(curr));
    }, 220);
  }
 syncBrowserTime(): void {
    const now = new Date();
    this.rtcDateTimeInput.set(this.formatDateTimeLocal(now));
    const formatted = `${now.getFullYear()}-${this.pad(now.getMonth() + 1)}-${this.pad(now.getDate())} ${this.pad(now.getHours())}:${this.pad(now.getMinutes())}:${this.pad(now.getSeconds())}`;
    this.sendCommand(`a ${formatted}`);
  }

    sendManualRtc(): void {
    const raw = this.rtcDateTimeInput().trim();
    if (!raw) {
      this.syncBrowserTime();
      return;
    }
    const normalized = raw.replace('T', ' ');
    const full = normalized.length === 16 ? `${normalized}:00` : normalized.slice(0, 19);
    this.sendCommand(`a ${full}`);
  }
   sendVkal(): void {
    const v = this.clamp(this.vkalInput(), 0.7, 1.3);
    this.vkalInput.set(Number(v.toFixed(2)));
    this.sendCommand(`vkal ${v.toFixed(2)}`);
  }

   sendRawCommand(event: Event): void {
    event.preventDefault();
    const cmd = this.rawCmdInput().trim();
    if (!cmd) return;
    this.sendCommand(cmd);
    this.rawCmdInput.set('');
  }
   clearLogs(): void {
    this.logs.set([]);
  }

   logDirectionLabel(dir: LogEntry['direction']): string {
    switch (dir) {
      case 'in':
        return 'GELEN';
      case 'out':
        return 'GİDEN';
      case 'err':
        return 'HATA';
      default:
        return 'SİSTEM';
    }
  }

  logBadgeClass(dir: LogEntry['direction']): string {
    switch (dir) {
      case 'in':
        return 'bg-emerald-500/20 text-emerald-300';
      case 'out':
        return 'bg-sky-500/20 text-sky-300';
      case 'err':
        return 'bg-rose-500/20 text-rose-300';
      default:
        return 'bg-slate-700 text-slate-300';
    }
  }
}
