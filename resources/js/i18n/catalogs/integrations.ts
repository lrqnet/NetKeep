import { defineMessages } from './define-messages';

export const integrationMessages = defineMessages({
    'integrations.linked_count': {
        en: 'Linked existing devices: {{count}}',
        pt_BR: 'Equipamentos existentes vinculados: {{count}}',
        es: 'Equipos existentes vinculados: {{count}}',
    },
    'integrations.view_links': {
        en: 'View all linked devices',
        pt_BR: 'Ver todos os equipamentos vinculados',
        es: 'Ver todos los equipos vinculados',
    },
    'integrations.links_failed': {
        en: 'Unable to load linked devices. Try again.',
        pt_BR: 'Não foi possível carregar os equipamentos vinculados. Tente novamente.',
        es: 'No se pudieron cargar los equipos vinculados. Inténtalo de nuevo.',
    },
    'integrations.backup_status.completed': {
        en: 'Completed',
        pt_BR: 'Concluído',
        es: 'Completado',
    },
    'integrations.backup_status.failed': {
        en: 'Failed',
        pt_BR: 'Falhou',
        es: 'Fallido',
    },
    'integrations.backup_status.running': {
        en: 'Running',
        pt_BR: 'Em andamento',
        es: 'En curso',
    },
    'integrations.backup_status.pending': {
        en: 'Pending',
        pt_BR: 'Pendente',
        es: 'Pendiente',
    },
    'integrations.backup_history': {
        en: 'Backup history',
        pt_BR: 'Histórico de backups',
        es: 'Historial de copias',
    },
    'integrations.previous_page': {
        en: 'Previous page',
        pt_BR: 'Página anterior',
        es: 'Página anterior',
    },
    'integrations.next_page': {
        en: 'Next page',
        pt_BR: 'Próxima página',
        es: 'Página siguiente',
    },
    'integrations.archived_history_of': {
        en: 'Archived history linked to {{name}}.',
        pt_BR: 'Histórico arquivado vinculado a {{name}}.',
        es: 'Historial archivado vinculado a {{name}}.',
    },
    'integrations.primary_history': {
        en: 'View primary device',
        pt_BR: 'Ver equipamento principal',
        es: 'Ver equipo principal',
    },
    'integrations.archived_histories': {
        en: 'Previous device histories',
        pt_BR: 'Históricos de equipamentos anteriores',
        es: 'Historiales de equipos anteriores',
    },
    'integrations.archived_histories_description': {
        en: 'Each archived device keeps its own configuration revisions. Open a history to view, compare, or download its revisions.',
        pt_BR: 'Cada equipamento arquivado mantém suas próprias versões de configuração. Abra um histórico para consultar, comparar ou baixar suas versões.',
        es: 'Cada equipo archivado conserva sus propias versiones de configuración. Abre un historial para consultar, comparar o descargar sus versiones.',
    },
    'integrations.collection_from_archive': {
        en: 'Previous device: {{name}}',
        pt_BR: 'Equipamento anterior: {{name}}',
        es: 'Equipo anterior: {{name}}',
    },
    'integrations.conflicts': {
        en: 'Resolve existing conflicts',
        pt_BR: 'Resolver conflitos existentes',
        es: 'Resolver conflictos existentes',
    },
    'integrations.conflicts_description': {
        en: 'Choose the device to keep. The conflicting record is archived with its backup and collection history; its settings are not transferred. Wait for active collections to finish.',
        pt_BR: 'Escolha o equipamento a manter. O registro em conflito será arquivado com seu histórico de backups e coletas; suas configurações não serão transferidas. Aguarde o término de coletas em andamento.',
        es: 'Elige el equipo que se conservará. El registro en conflicto se archivará con su historial de copias y recolecciones; su configuración no se transferirá. Espera a que terminen las recolecciones activas.',
    },
    'integrations.primary_device': {
        en: 'Device to keep',
        pt_BR: 'Equipamento a manter',
        es: 'Equipo que se conservará',
    },
    'integrations.resolve_conflict': {
        en: 'Link and archive duplicate',
        pt_BR: 'Vincular e arquivar duplicado',
        es: 'Vincular y archivar duplicado',
    },
    'integrations.confirm_resolve': {
        en: 'Archive the conflicting record and link its source to the selected device? Its settings will not be transferred.',
        pt_BR: 'Arquivar o registro em conflito e vincular sua fonte ao equipamento selecionado? As configurações dele não serão transferidas.',
        es: '¿Archivar el registro en conflicto y vincular su fuente al equipo seleccionado? Su configuración no se transferirá.',
    },
    'integrations.no_candidate': {
        en: 'No eligible device with the same IP is available.',
        pt_BR: 'Nenhum equipamento elegível com o mesmo IP está disponível.',
        es: 'No hay ningún equipo elegible con la misma IP.',
    },
    'integrations.filter_site': {
        en: 'Site filter (exact name, optional)',
        pt_BR: 'Filtro de local (nome exato, opcional)',
        es: 'Filtro de sitio (nombre exacto, opcional)',
    },
    'integrations.filter_tag': {
        en: 'Tag filter (exact name, optional)',
        pt_BR: 'Filtro de tag (nome exato, opcional)',
        es: 'Filtro de etiqueta (nombre exacto, opcional)',
    },
    'integrations.duplicate_policy': {
        en: 'Matching IP in another source',
        pt_BR: 'IP existente em outra fonte',
        es: 'IP existente en otra fuente',
    },
    'integrations.duplicate_conflict': {
        en: 'Flag a conflict',
        pt_BR: 'Sinalizar conflito',
        es: 'Marcar conflicto',
    },
    'integrations.duplicate_link': {
        en: 'Link to the existing device',
        pt_BR: 'Vincular ao equipamento existente',
        es: 'Vincular al equipo existente',
    },
    'integrations.filter_explanation': {
        en: 'Filters apply to imports and updates; excluded devices are preserved. Linking also resolves existing conflicts when there is one safe match. Linked sources do not overwrite the existing device.',
        pt_BR: 'Filtros afetam importações e atualizações; equipamentos excluídos são preservados. O vínculo também resolve conflitos existentes quando há uma única correspondência segura. Fontes vinculadas não alteram o equipamento existente.',
        es: 'Los filtros afectan importaciones y actualizaciones; se conservan los equipos excluidos. La vinculación también resuelve conflictos existentes cuando hay una única coincidencia segura. Las fuentes vinculadas no modifican el equipo existente.',
    },
    'integrations.linked_devices': {
        en: 'Linked existing devices:',
        pt_BR: 'Equipamentos existentes vinculados:',
        es: 'Equipos existentes vinculados:',
    },
    'integrations.title': {
        en: 'Integrations',
        pt_BR: 'Integrações',
        es: 'Integraciones',
    },
    'integrations.eyebrow': {
        en: 'External systems',
        pt_BR: 'Sistemas externos',
        es: 'Sistemas externos',
    },
    'integrations.heading': {
        en: 'Inventory integrations',
        pt_BR: 'Integrações de inventário',
        es: 'Integraciones de inventario',
    },
    'integrations.description': {
        en: 'Connect read-only inventory sources while keeping credentials, drivers, and collection schedules under NetKeep control.',
        pt_BR: 'Conecte fontes de inventário somente para leitura, mantendo credenciais, drivers e agendas de coleta sob controle do NetKeep.',
        es: 'Conecta fuentes de inventario de solo lectura y mantiene credenciales, controladores y agendas de recolección bajo el control de NetKeep.',
    },
    'integrations.inventory': {
        en: 'External inventory',
        pt_BR: 'Inventário externo',
        es: 'Inventario externo',
    },
    'integrations.inventory_description': {
        en: 'LibreNMS and NetBox update identity, IP, location, tags, and status. Credentials and schedules remain in NetKeep.',
        pt_BR: 'LibreNMS e NetBox atualizam identidade, IP, local, tags e estado. Credenciais e agenda continuam no NetKeep.',
        es: 'LibreNMS y NetBox actualizan identidad, IP, ubicación, etiquetas y estado. Las credenciales y agendas permanecen en NetKeep.',
    },
    'integrations.last_sync': {
        en: 'Last sync: {{date}}',
        pt_BR: 'Última sincronização: {{date}}',
        es: 'Última sincronización: {{date}}',
    },
    'integrations.never_synced': {
        en: 'Not synchronized yet',
        pt_BR: 'Ainda não sincronizado',
        es: 'Aún no sincronizado',
    },
    'integrations.sync': {
        en: 'Synchronize',
        pt_BR: 'Sincronizar',
        es: 'Sincronizar',
    },
    'integrations.add_source': {
        en: 'Add source',
        pt_BR: 'Adicionar fonte',
        es: 'Agregar fuente',
    },
    'integrations.platform': {
        en: 'System',
        pt_BR: 'Sistema',
        es: 'Sistema',
    },
    'integrations.main_noc': {
        en: 'Main NOC',
        pt_BR: 'NOC principal',
        es: 'NOC principal',
    },
    'integrations.base_url': {
        en: 'Base URL',
        pt_BR: 'URL base',
        es: 'URL base',
    },
    'integrations.api_token': {
        en: 'API token',
        pt_BR: 'Token de API',
        es: 'Token de API',
    },
    'integrations.save_source': {
        en: 'Save source',
        pt_BR: 'Salvar fonte',
        es: 'Guardar fuente',
    },
    'integrations.manage_source': {
        en: 'Manage source',
        pt_BR: 'Gerenciar fonte',
        es: 'Administrar fuente',
    },
    'integrations.replacement_token': {
        en: 'New API token (leave blank to keep current token)',
        pt_BR: 'Novo token de API (deixe em branco para manter o atual)',
        es: 'Nuevo token de API (déjelo vacío para conservar el actual)',
    },
    'integrations.interval_seconds': {
        en: 'Sync interval in seconds (300–86400)',
        pt_BR: 'Intervalo de sincronização em segundos (300–86400)',
        es: 'Intervalo de sincronización en segundos (300–86400)',
    },
    'integrations.automatic_sync': {
        en: 'Automatic synchronization',
        pt_BR: 'Sincronização automática',
        es: 'Sincronización automática',
    },
    'integrations.enabled': {
        en: 'Automatic sync enabled',
        pt_BR: 'Sincronização automática ativada',
        es: 'Sincronización automática activada',
    },
    'integrations.paused': {
        en: 'Automatic sync paused',
        pt_BR: 'Sincronização automática pausada',
        es: 'Sincronización automática pausada',
    },
    'integrations.interval_value': {
        en: 'Every {{seconds}} seconds',
        pt_BR: 'A cada {{seconds}} segundos',
        es: 'Cada {{seconds}} segundos',
    },
    'integrations.save_changes': {
        en: 'Save changes',
        pt_BR: 'Salvar alterações',
        es: 'Guardar cambios',
    },
});
