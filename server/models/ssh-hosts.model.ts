import type { SqlExecutor } from '../database/database.js';

export interface ApprovedSshHost {
    hostname: string | null;
    ip_address: string;
    port: number;
    approved_resolved_addresses: string[] | null;
    ssh_host_key: string;
}

export class SshHostsModel {
    constructor(private readonly database: SqlExecutor) {}

    async approved(): Promise<ApprovedSshHost[]> {
        const result = await this.database.query<ApprovedSshHost>(
            "SELECT hostname, ip_address, port, approved_resolved_addresses, ssh_host_key FROM devices WHERE deleted_at IS NULL AND enabled=true AND approval_status='approved' AND transport='ssh' AND ssh_host_key IS NOT NULL ORDER BY uuid",
        );

        return result.rows;
    }
}
