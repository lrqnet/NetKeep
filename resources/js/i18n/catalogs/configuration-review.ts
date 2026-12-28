import { defineMessages } from './define-messages';

export const configurationReviewMessages = defineMessages({
    'review.windows': {
        en: 'Maintenance windows',
        pt_BR: 'Janelas de manutenção',
        es: 'Ventanas de mantenimiento',
        fr: 'Fenêtres de maintenance',
    },
    'review.active': {
        en: 'Monitoring active',
        pt_BR: 'Monitoramento ativo',
        es: 'Monitoreo activo',
        fr: 'Surveillance active',
    },
    'review.inactive': {
        en: 'Monitoring off',
        pt_BR: 'Monitoramento desativado',
        es: 'Monitoreo desactivado',
        fr: 'Surveillance désactivée',
    },
    'review.policy': {
        en: 'New changes are checked against the Git commit time. Monitoring starts when you register the first window and continues after it ends. Remove all windows to stop it.',
        pt_BR: 'Novas mudanças são verificadas pelo horário do commit Git. O monitoramento começa ao cadastrar a primeira janela e continua após o fim dela. Remova todas as janelas para desativá-lo.',
        es: 'Los cambios nuevos se comprueban según la hora del commit Git. El monitoreo empieza al registrar la primera ventana y continúa tras su fin. Elimina todas las ventanas para desactivarlo.',
        fr: 'Les nouvelles modifications sont comparées à l’heure du commit Git. La surveillance démarre lorsque vous enregistrez la première fenêtre et se poursuit après sa fin. Supprimez toutes les fenêtres pour l’arrêter.',
    },
    'review.ticket': {
        en: 'Ticket ID',
        pt_BR: 'Número do chamado',
        es: 'Número de solicitud',
        fr: 'ID du ticket',
    },
    'review.ticket_hint': {
        en: 'Use an ID such as CHG-2048. Do not include secrets.',
        pt_BR: 'Use um identificador como CHG-2048. Não inclua dados sigilosos.',
        es: 'Usa un identificador como CHG-2048. No incluyas datos confidenciales.',
        fr: 'Utilisez un ID tel que CHG-2048. N’incluez aucun secret.',
    },
    'review.start': {
        en: 'Start',
        pt_BR: 'Início',
        es: 'Inicio',
        fr: 'Début',
    },
    'review.end': {
        en: 'End',
        pt_BR: 'Fim',
        es: 'Fin',
        fr: 'Fin',
    },
    'review.zone': {
        en: 'Local time in {{zone}}',
        pt_BR: 'Hora local em {{zone}}',
        es: 'Hora local en {{zone}}',
        fr: 'Heure locale ({{zone}})',
    },
    'review.schedule': {
        en: 'Add window',
        pt_BR: 'Cadastrar janela',
        es: 'Registrar ventana',
        fr: 'Ajouter une fenêtre',
    },
    'review.remove': {
        en: 'Remove',
        pt_BR: 'Remover',
        es: 'Eliminar',
        fr: 'Supprimer',
    },
    'review.confirm': {
        en: 'Confirm removal',
        pt_BR: 'Confirmar remoção',
        es: 'Confirmar eliminación',
        fr: 'Confirmer la suppression',
    },
    'review.cancel': {
        en: 'Cancel',
        pt_BR: 'Cancelar',
        es: 'Cancelar',
        fr: 'Annuler',
    },
    'review.outside': {
        en: 'Outside a maintenance window',
        pt_BR: 'Fora da janela de manutenção',
        es: 'Fuera de la ventana de mantenimiento',
        fr: 'Hors fenêtre de maintenance',
    },
    'review.inside': {
        en: 'Within a maintenance window',
        pt_BR: 'Dentro da janela de manutenção',
        es: 'Dentro de la ventana de mantenimiento',
        fr: 'Dans une fenêtre de maintenance',
    },
    'review.adjacent': {
        en: 'Compare a version with its immediate predecessor to acknowledge a single change.',
        pt_BR: 'Compare uma versão com a anterior para reconhecer uma mudança por vez.',
        es: 'Compara una versión con la anterior para reconocer un cambio a la vez.',
        fr: 'Comparez une version avec celle qui la précède immédiatement pour valider une seule modification.',
    },
    'review.acknowledge': {
        en: 'Acknowledge change',
        pt_BR: 'Reconhecer mudança',
        es: 'Reconocer cambio',
        fr: 'Valider la modification',
    },
    'review.reviewed': {
        en: 'Acknowledged',
        pt_BR: 'Reconhecida',
        es: 'Reconocido',
        fr: 'Validée',
    },
    'review.reviewer': {
        en: 'Acknowledged by {{name}} on {{date}}',
        pt_BR: 'Reconhecida por {{name}} em {{date}}',
        es: 'Reconocido por {{name}} el {{date}}',
        fr: 'Validée par {{name}} le {{date}}',
    },
    'review.removed': {
        en: 'Deleted user',
        pt_BR: 'Usuário excluído',
        es: 'Usuario eliminado',
        fr: 'Utilisateur supprimé',
    },
});
