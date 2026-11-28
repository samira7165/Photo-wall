import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Photo } from './photos.service';

/**
 * Pushes every new photo to all 5 screens at the same moment.
 * Screens connect with socket.io and listen for the `photo` event.
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class PhotosGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  /** Set by PhotosService so a screen that (re)connects shows the current photo. */
  latestProvider: () => Photo | null = () => null;
  /** Set by FramesService so a (re)connecting screen gets the current frames. */
  framesProvider: () => Record<string, unknown> = () => ({});
  /** Set by PrintService: is printing available (local printer, or print helper online)? */
  printerProvider: () => unknown = () => null;

  handleConnection(client: Socket) {
    client.emit('frames', this.framesProvider());
    client.emit('printer', this.printerProvider());
    const latest = this.latestProvider();
    if (latest) client.emit('photo', latest);
  }

  broadcastFrames(frames: Record<string, unknown>) {
    this.server.emit('frames', frames);
  }

  broadcastPhoto(photo: Photo) {
    this.server.emit('photo', photo);
  }

  broadcastDeleted(id: string) {
    this.server.emit('deleted', { id });
  }

  broadcastPrinter(status: unknown) {
    this.server?.emit('printer', status);
  }

  broadcastClear() {
    this.server.emit('clear');
  }
}
