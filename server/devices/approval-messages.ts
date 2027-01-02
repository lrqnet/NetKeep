export const approvalMessages = {
    en: {
        approved: 'Device approved for collection.',
        ssh_host_key_unavailable:
            'The SSH host key could not be obtained. Check that NetKeep can reach the device and that SSH is listening on the configured port.',
        approval_engine_failed:
            'Oxidized did not become healthy. Approval was revoked automatically.',
        target_blocked:
            'This target is invalid or belongs to a permanently blocked network.',
        telnet_disabled: 'Telnet is disabled in safe mode.',
        publish_before_assignment:
            'Publish this custom model before approving equipment that uses it.',
        raw_disabled: 'Arbitrary Ruby is disabled in safe mode.',
        driver_not_reviewed:
            'This Oxidized driver has not been reviewed for read-only operation.',
    },
    pt_BR: {
        approved: 'Equipamento aprovado para coleta.',
        ssh_host_key_unavailable:
            'Não foi possível obter a chave do host SSH. Verifique se o NetKeep alcança o equipamento e se o SSH está ativo na porta configurada.',
        approval_engine_failed:
            'O Oxidized não ficou saudável. A aprovação foi revogada automaticamente.',
        target_blocked:
            'O destino é inválido ou pertence a uma rede permanentemente bloqueada.',
        telnet_disabled: 'O Telnet está desativado no modo seguro.',
        publish_before_assignment:
            'Publique este modelo personalizado antes de aprovar equipamentos que o utilizam.',
        raw_disabled: 'Ruby arbitrário está desativado no modo seguro.',
        driver_not_reviewed:
            'Este driver do Oxidized ainda não foi revisado para operação somente leitura.',
    },
    es: {
        approved: 'Equipo aprobado para recolección.',
        ssh_host_key_unavailable:
            'No se pudo obtener la clave del host SSH. Verifica que NetKeep pueda alcanzar el equipo y que SSH esté activo en el puerto configurado.',
        approval_engine_failed:
            'Oxidized no quedó saludable. La aprobación fue revocada automáticamente.',
        target_blocked:
            'El destino no es válido o pertenece a una red bloqueada permanentemente.',
        telnet_disabled: 'Telnet está desactivado en modo seguro.',
        publish_before_assignment:
            'Publica este modelo personalizado antes de aprobar equipos que lo utilizan.',
        raw_disabled: 'Ruby arbitrario está desactivado en modo seguro.',
        driver_not_reviewed:
            'Este driver de Oxidized aún no fue revisado para operar en modo de solo lectura.',
    },
};
