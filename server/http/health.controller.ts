import { Controller, Get, Header } from '@nestjs/common';

@Controller()
export class HealthController {
    @Get('up')
    @Header('Cache-Control', 'no-store')
    health(): { status: string } {
        return { status: 'ok' };
    }
}
