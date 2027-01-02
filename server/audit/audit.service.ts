import type { Database } from '../database/database.js';
import { AuditModel } from '../models/audit.model.js';

export class AuditService {
    private readonly model: AuditModel;
    constructor(database: Database) {
        this.model = new AuditModel(database);
    }

    async page(action: string, page: number) {
        const [total, data] = await Promise.all([
            this.model.count(action),
            this.model.page(action, (page - 1) * 50),
        ]);
        const lastPage = Math.max(1, Math.ceil(total / 50));
        const url = (number: number) => {
            const query = new URLSearchParams();

            if (action) {
                query.set('action', action);
            }

            query.set('page', String(number));

            return '/audit?' + query.toString();
        };

        return {
            data,
            current_page: page,
            last_page: lastPage,
            per_page: 50,
            total,
            from: data.length ? (page - 1) * 50 + 1 : null,
            to: data.length ? (page - 1) * 50 + data.length : null,
            path: '/audit',
            first_page_url: url(1),
            last_page_url: url(lastPage),
            prev_page_url: page > 1 ? url(page - 1) : null,
            next_page_url: page < lastPage ? url(page + 1) : null,
        };
    }
}
