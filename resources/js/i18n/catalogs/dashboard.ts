import { defineMessages } from './define-messages';

export const dashboardMessages = defineMessages({
    'dashboard.retry': {
        en: 'Retry',
        pt_BR: 'Tentar novamente',
        es: 'Reintentar',
    },
    'dashboard.title': {
        en: 'Overview',
        pt_BR: 'Visão geral',
        es: 'Resumen',
    },
    'dashboard.operation': {
        en: 'Operation',
        pt_BR: 'Operação',
        es: 'Operación',
    },
    'dashboard.heading': {
        en: 'Your network, all in one place',
        pt_BR: 'Sua rede, em um só lugar',
        es: 'Tu red, todo en un solo lugar',
    },
    'dashboard.description': {
        en: 'Collection health, recent changes and inventory coverage.',
        pt_BR: 'Saúde das coletas, alterações recentes e cobertura do inventário.',
        es: 'Estado de las recolecciones, cambios recientes y cobertura del inventario.',
    },
    'dashboard.manage_devices': {
        en: 'Manage devices',
        pt_BR: 'Gerenciar equipamentos',
        es: 'Administrar equipos',
    },
    'dashboard.protected': {
        en: 'Active',
        pt_BR: 'Ativos',
        es: 'Activos',
    },
    'dashboard.healthy': {
        en: 'Healthy',
        pt_BR: 'Saudáveis',
        es: 'Saludables',
    },
    'dashboard.failing': {
        en: 'Failing',
        pt_BR: 'Com falha',
        es: 'Con fallas',
    },
    'dashboard.overdue': {
        en: 'Overdue',
        pt_BR: 'Atrasados',
        es: 'Atrasados',
    },
    'dashboard.recent_devices': {
        en: 'Recent devices',
        pt_BR: 'Equipamentos recentes',
        es: 'Equipos recientes',
    },
    'dashboard.last_activity': {
        en: 'Last recorded activity',
        pt_BR: 'Última atividade registrada',
        es: 'Última actividad registrada',
    },
    'dashboard.view_all': {
        en: 'View all',
        pt_BR: 'Ver todos',
        es: 'Ver todos',
    },
    'dashboard.no_devices': {
        en: 'No devices yet',
        pt_BR: 'Nenhum equipamento ainda',
        es: 'Aún no hay equipos',
    },
    'dashboard.no_devices_hint': {
        en: 'Add one manually or synchronize an inventory source.',
        pt_BR: 'Adicione manualmente ou sincronize uma fonte de inventário.',
        es: 'Agrega uno manualmente o sincroniza una fuente de inventario.',
    },
    'dashboard.no_site': {
        en: 'No site',
        pt_BR: 'Sem site',
        es: 'Sin sitio',
    },
    'dashboard.engine_online': {
        en: 'Engine online',
        pt_BR: 'Motor online',
        es: 'Motor en línea',
    },
    'dashboard.engine_unavailable': {
        en: 'Engine unavailable',
        pt_BR: 'Motor indisponível',
        es: 'Motor no disponible',
    },
    'dashboard.engine_nodes': {
        en: '{{count}} nodes loaded by the engine',
        pt_BR: '{{count}} nós carregados pelo motor',
        es: '{{count}} nodos cargados por el motor',
    },
    'dashboard.engine_hint': {
        en: 'Check the container and internal network.',
        pt_BR: 'Confira o contêiner e a rede interna.',
        es: 'Revisa el contenedor y la red interna.',
    },
    'dashboard.recent_changes': {
        en: 'Recent changes',
        pt_BR: 'Mudanças recentes',
        es: 'Cambios recientes',
    },
    'dashboard.no_changes': {
        en: 'No changes recorded.',
        pt_BR: 'Nenhuma mudança registrada.',
        es: 'No hay cambios registrados.',
    },
    'dashboard.configuration_changed': {
        en: 'Configuration changed',
        pt_BR: 'Configuração alterada',
        es: 'Configuración modificada',
    },
    'status.healthy': {
        en: 'Healthy',
        pt_BR: 'Saudável',
        es: 'Saludable',
    },
    'status.failing': {
        en: 'Failing',
        pt_BR: 'Com falha',
        es: 'Con fallas',
    },
    'status.pending': {
        en: 'Pending',
        pt_BR: 'Pendente',
        es: 'Pendiente',
    },
    'status.conflict': {
        en: 'Conflict',
        pt_BR: 'Conflito',
        es: 'Conflicto',
    },
    'status.disabled': {
        en: 'Disabled',
        pt_BR: 'Desativado',
        es: 'Desactivado',
    },
    'coverage.title': {
        en: 'Coverage by site',
        pt_BR: 'Cobertura por site',
        es: 'Cobertura por sitio',
    },
    'coverage.description': {
        en: 'Active, approved devices. Changes refer to saved configuration changes in the last 24 hours. On-time counts scheduled collections that succeeded within the device timeout plus 60 seconds.',
        pt_BR: 'Equipamentos ativos e aprovados. Mudanças indicam alterações de configuração gravadas nas últimas 24 h. No prazo indica coletas agendadas concluídas com sucesso até o timeout do equipamento mais 60 s.',
        es: 'Equipos activos y aprobados. Los cambios corresponden a configuraciones modificadas en las últimas 24 h. A tiempo indica recolecciones programadas correctas dentro del tiempo límite del equipo más 60 s.',
    },
    'coverage.never': {
        en: 'Never collected',
        pt_BR: 'Nunca coletados',
        es: 'Nunca recolectados',
    },
    'coverage.stale': {
        en: 'No copy in 24 h',
        pt_BR: 'Sem cópia em 24 h',
        es: 'Sin copia en 24 h',
    },
    'coverage.changed': {
        en: 'Changed in 24 h',
        pt_BR: 'Mudanças em 24 h',
        es: 'Cambios en 24 h',
    },
    'coverage.queued': {
        en: 'Waiting',
        pt_BR: 'Na fila',
        es: 'En cola',
    },
    'coverage.wait': {
        en: 'P95 wait',
        pt_BR: 'Espera p95',
        es: 'Espera p95',
    },
    'coverage.duration': {
        en: 'P95 duration',
        pt_BR: 'Duração p95',
        es: 'Duración p95',
    },
    'coverage.oldest': {
        en: 'Oldest wait',
        pt_BR: 'Maior espera atual',
        es: 'Mayor espera actual',
    },
    'coverage.on_time': {
        en: 'On time',
        pt_BR: 'No prazo',
        es: 'A tiempo',
    },
    'coverage.at_risk': {
        en: 'Cycle exceeds interval',
        pt_BR: 'Ciclo acima do intervalo',
        es: 'Ciclo superior al intervalo',
    },
    'coverage.scenario': {
        en: 'If immediate refills fail, dispatch runs every {{cadence}} s. The estimate uses up to {{limit}} slots per assigned site, device timeouts, observed durations and queue delays.',
        pt_BR: 'Se a reposição imediata falhar, há um despacho a cada {{cadence}} s. A estimativa usa até {{limit}} vagas por site atribuído, limites de tempo dos equipamentos, durações observadas e espera na fila.',
        es: 'Si falla la reposición inmediata, hay un despacho cada {{cadence}} s. La estimación usa hasta {{limit}} cupos por sitio asignado, límites de tiempo, duraciones observadas y espera en cola.',
    },
    'coverage.samples': {
        en: 'Sample of {{count}} recent scheduled runs in 24 h',
        pt_BR: 'Amostra de {{count}} coletas agendadas recentes em 24 h',
        es: 'Muestra de {{count}} recolecciones programadas recientes en 24 h',
    },
    'coverage.empty': {
        en: 'No approved active devices yet.',
        pt_BR: 'Ainda não há equipamentos ativos e aprovados.',
        es: 'Todavía no hay equipos activos y aprobados.',
    },
    'coverage.previous': {
        en: 'Previous sites',
        pt_BR: 'Sites anteriores',
        es: 'Sitios anteriores',
    },
    'coverage.next': {
        en: 'Next sites',
        pt_BR: 'Próximos sites',
        es: 'Siguientes sitios',
    },
    'coverage.all': {
        en: 'All devices',
        pt_BR: 'Todos os equipamentos',
        es: 'Todos los equipos',
    },
    'coverage.all_sites': {
        en: 'All sites',
        pt_BR: 'Todos os sites',
        es: 'Todos los sitios',
    },
    'coverage.clear': {
        en: 'Clear filters',
        pt_BR: 'Limpar filtros',
        es: 'Borrar filtros',
    },
    'coverage.search_name': {
        en: 'Search by name',
        pt_BR: 'Buscar por nome',
        es: 'Buscar por nombre',
    },
});
