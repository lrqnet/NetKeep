import { defineMessages } from './define-messages';

export const panosLabMessages = defineMessages({
    'panos_lab.title': {
        en: 'PAN-OS XML API lab check',
        pt_BR: 'Ensaio de laboratório da API XML PAN-OS',
        es: 'Prueba de laboratorio de la API XML PAN-OS',
    },
    'panos_lab.description': {
        en: 'Checks the active configuration over verified HTTPS on port 443. Only its size and SHA-256 are displayed. This check does not save a backup.',
        pt_BR: 'Consulta a configuração ativa por HTTPS verificado na porta 443. Exibe apenas o tamanho e o SHA-256. O ensaio não grava um backup.',
        es: 'Consulta la configuración activa por HTTPS verificado en el puerto 443. Muestra solo el tamaño y el SHA-256. La prueba no guarda una copia.',
    },
    'panos_lab.blocked': {
        en: 'The FTD driver can delete an existing export on the device and create an unencrypted file. It stays blocked. The native PAN-OS API driver can put credentials in URLs and is also blocked.',
        pt_BR: 'O driver FTD pode apagar uma exportação existente no equipamento e criar um arquivo sem criptografia. Ele permanece bloqueado. O driver nativo da API PAN-OS pode colocar credenciais em URLs e também está bloqueado.',
        es: 'El controlador FTD puede borrar una exportación existente en el equipo y crear un archivo sin cifrar. Permanece bloqueado. El controlador nativo de la API PAN-OS puede incluir credenciales en URL y también está bloqueado.',
    },
    'panos_lab.key': {
        en: 'Dedicated read-only API key',
        pt_BR: 'Chave de API dedicada com acesso somente leitura',
        es: 'Clave de API exclusiva de solo lectura',
    },
    'panos_lab.agree': {
        en: 'I am authorized to test the lab device at {{address}} with this dedicated read-only key.',
        pt_BR: 'Tenho autorização para testar o equipamento de laboratório {{address}} com esta chave dedicada de somente leitura.',
        es: 'Tengo autorización para probar el equipo de laboratorio {{address}} con esta clave exclusiva de solo lectura.',
    },
    'panos_lab.start': {
        en: 'Run lab check',
        pt_BR: 'Executar ensaio',
        es: 'Ejecutar prueba',
    },
    'panos_lab.confirm': {
        en: 'Confirm password to continue',
        pt_BR: 'Confirmar senha para continuar',
        es: 'Confirmar contraseña para continuar',
    },
    'panos_lab.failed': {
        en: 'The check could not verify an active configuration. Check the certificate, permissions and address.',
        pt_BR: 'O ensaio não conseguiu validar uma configuração ativa. Confira o certificado, as permissões e o endereço.',
        es: 'La prueba no pudo verificar una configuración activa. Comprueba el certificado, los permisos y la dirección.',
    },
    'panos_lab.result': {
        en: 'Active configuration verified · {{bytes}} bytes',
        pt_BR: 'Configuração ativa verificada · {{bytes}} bytes',
        es: 'Configuración activa verificada · {{bytes}} bytes',
    },
});
