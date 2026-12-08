// Demo backend: a made-up playlist that answers every command locally.
// Lets anyone, a catalogue moderator included, try the app without a music server.
import type { Backend, Command, Track } from "../core/types.ts";

const PLAYLIST: [string, string, string, number][] = [
  ["Signals Over the Harbour", "The Low Tides", "Night Ferry", 214],
  ["Copper Wire Lullaby", "Mira Vale", "Small Hours", 187],
  ["Paper Satellites", "Northbound Static", "Orbit Season", 243],
  ["Late Train to Nowhere in Particular", "Ada & the Lanterns", "Platform Nine", 198],
  ["Glass Garden", "Kofi Arden Trio", "Greenhouse Sessions", 265],
];

export class DemoBackend implements Backend {
  readonly label = "Demo";
  private index = 0;
  private position = 0;
  private paused = false;
  private volume = 60;
  private last = Date.now();

  async connect(): Promise<string> {
    return "Demo mode";
  }

  private advance(): void {
    const now = Date.now();
    if (!this.paused) this.position += (now - this.last) / 1000;
    this.last = now;
    while (this.position >= PLAYLIST[this.index][3]) {
      this.position -= PLAYLIST[this.index][3];
      this.index = (this.index + 1) % PLAYLIST.length;
    }
  }

  async nowPlaying(): Promise<Track | null> {
    this.advance();
    const [title, artist, album, duration] = PLAYLIST[this.index];
    return {
      id: `demo-${this.index}`, title, artist, album, duration,
      position: this.position, paused: this.paused, volume: this.volume, device: "Demo player", user: "",
    };
  }

  canControl(_command: Command): boolean {
    return true;
  }

  async control(command: Command): Promise<void> {
    this.advance();
    switch (command) {
      case "playpause": this.paused = !this.paused; break;
      case "next": this.index = (this.index + 1) % PLAYLIST.length; this.position = 0; break;
      case "previous":
        if (this.position < 3) this.index = (this.index + PLAYLIST.length - 1) % PLAYLIST.length;
        this.position = 0;
        break;
      case "volup": this.volume = Math.min(100, this.volume + 5); break;
      case "voldown": this.volume = Math.max(0, this.volume - 5); break;
    }
  }
}
