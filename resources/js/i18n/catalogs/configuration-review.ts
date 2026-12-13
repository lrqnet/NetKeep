import { defineMessages } from './define-messages';

export const configurationReviewMessages = defineMessages({
    'review.windows': {
        en: 'Maintenance windows',
        pt_BR: 'Janelas de manutenção',
        es: 'Ventanas de mantenimiento',
    },
    'review.active': {
        en: 'Monitoring active',
        pt_BR: 'Monitoramento ativo',
        es: 'Monitoreo activo',
    },
    'review.inactive': {
        en: 'Monitoring off',
        pt_BR: 'Monitoramento desativado',
        es: 'Monitoreo desactivado',
    },
    'review.policy': {
        en: 'New changes are checked against the Git commit time. Monitoring starts when you register the first window and continues after it ends. Remove all windows to stop it.',
        pt_BR: 'Novas mudanças são verificadas pelo horário do commit Git. O monitoramento começa ao cadastrar a primeira janela e continua após o fim dela. Remova todas as janelas para desativá-lo.',
        es: 'Los cambios nuevos se comprueban según la hora del commit Git. El monitoreo empieza al registrar la primera ventana y continúa tras su fin. Elimina todas las ventanas para desactivarlo.',
    },
    'review.ticket': {
        en: 'Ticket ID',
        pt_BR: 'Número do chamado',
        es: 'Número de solicitud',
    },
    'review.ticket_hint': {
        en: 'Use an ID such as CHG-2048. Do not include secrets.',
        pt_BR: 'Use um identificador como CHG-2048. Não inclua dados sigilosos.',
        es: 'Usa un identificador como CHG-2048. No incluyas datos confidenciales.',
    },
    'review.start': {
        en: 'Start',
        pt_BR: 'Início',
        es: 'Inicio',
    },
    'review.end': {
        en: 'End',
        pt_BR: 'Fim',
        es: 'Fin',
    },
    'review.zone': {
        en: 'Local time in {{zone}}',
        pt_BR: 'Hora local em {{zone}}',
        es: 'Hora local en {{zone}}',
    },
    'review.schedule': {
        en: 'Add window',
        pt_BR: 'Cadastrar janela',
        es: 'Registrar ventana',
    },
    'review.remove': {
        en: 'Remove',
        pt_BR: 'Remover',
        es: 'Eliminar',
    },
    'review.confirm': {
        en: 'Confirm removal',
        pt_BR: 'Confirmar remoção',
        es: 'Confirmar eliminación',
    },
    'review.cancel': {
        en: 'Cancel',
        pt_BR: 'Cancelar',
        es: 'Cancelar',
    },
    'review.outside': {
        en: 'Outside a maintenance window',
        pt_BR: 'Fora da janela de manutenção',
        es: 'Fuera de la ventana de mantenimiento',
    },
    'review.inside': {
        en: 'Within a maintenance window',
        pt_BR: 'Dentro da janela de manutenção',
        es: 'Dentro de la ventana de mantenimiento',
    },
    'review.adjacent': {
        en: 'Compare a version with its immediate predecessor to acknowledge a single change.',
        pt_BR: 'Compare uma versão com a anterior para reconhecer uma mudança por vez.',
        es: 'Compara una versión con la anterior para reconocer un cambio a la vez.',
    },
    'review.acknowledge': {
        en: 'Acknowledge change',
        pt_BR: 'Reconhecer mudança',
        es: 'Reconocer cambio',
    },
    'review.reviewed': {
        en: 'Acknowledged',
        pt_BR: 'Reconhecida',
        es: 'Reconocido',
    },
    'review.reviewer': {
        en: 'Acknowledged by {{name}} on {{date}}',
        pt_BR: 'Reconhecida por {{name}} em {{date}}',
        es: 'Reconocido por {{name}} el {{date}}',
    },
    'review.removed': {
        en: 'Deleted user',
        pt_BR: 'Usuário excluído',
        es: 'Usuario eliminado',
    },
});
