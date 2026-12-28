import { defineMessages } from './define-messages';

export const panosLabMessages = defineMessages({
    'panos_lab.title': {
        en: 'PAN-OS XML API lab check',
        pt_BR: 'Ensaio de laboratório da API XML PAN-OS',
        es: 'Prueba de laboratorio de la API XML PAN-OS',
        fr: 'Vérification de laboratoire de l’API XML PAN-OS',
    },
    'panos_lab.description': {
        en: 'Checks the active configuration over verified HTTPS on port 443. Only its size and SHA-256 are displayed. This check does not save a backup.',
        pt_BR: 'Consulta a configuração ativa por HTTPS verificado na porta 443. Exibe apenas o tamanho e o SHA-256. O ensaio não grava um backup.',
        es: 'Consulta la configuración activa por HTTPS verificado en el puerto 443. Muestra solo el tamaño y el SHA-256. La prueba no guarda una copia.',
        fr: 'Vérifie la configuration active en HTTPS vérifié sur le port 443. Seuls sa taille et son SHA-256 sont affichés. Cette vérification n’enregistre aucune sauvegarde.',
    },
    'panos_lab.blocked': {
        en: 'The FTD driver can delete an existing export on the device and create an unencrypted file. It stays blocked. The native PAN-OS API driver can put credentials in URLs and is also blocked.',
        pt_BR: 'O driver FTD pode apagar uma exportação existente no equipamento e criar um arquivo sem criptografia. Ele permanece bloqueado. O driver nativo da API PAN-OS pode colocar credenciais em URLs e também está bloqueado.',
        es: 'El controlador FTD puede borrar una exportación existente en el equipo y crear un archivo sin cifrar. Permanece bloqueado. El controlador nativo de la API PAN-OS puede incluir credenciales en URL y también está bloqueado.',
        fr: 'Le pilote FTD peut supprimer un export existant sur l’équipement et créer un fichier non chiffré. Il reste bloqué. Le pilote natif de l’API PAN-OS peut placer des identifiants dans les URL et est également bloqué.',
    },
    'panos_lab.key': {
        en: 'Dedicated read-only API key',
        pt_BR: 'Chave de API dedicada com acesso somente leitura',
        es: 'Clave de API exclusiva de solo lectura',
        fr: 'Clé d’API dédiée en lecture seule',
    },
    'panos_lab.agree': {
        en: 'I am authorized to test the lab device at {{address}} with this dedicated read-only key.',
        pt_BR: 'Tenho autorização para testar o equipamento de laboratório {{address}} com esta chave dedicada de somente leitura.',
        es: 'Tengo autorización para probar el equipo de laboratorio {{address}} con esta clave exclusiva de solo lectura.',
        fr: 'Je suis autorisé à tester l’équipement de laboratoire {{address}} avec cette clé dédiée en lecture seule.',
    },
    'panos_lab.start': {
        en: 'Run lab check',
        pt_BR: 'Executar ensaio',
        es: 'Ejecutar prueba',
        fr: 'Lancer la vérification',
    },
    'panos_lab.confirm': {
        en: 'Confirm password to continue',
        pt_BR: 'Confirmar senha para continuar',
        es: 'Confirmar contraseña para continuar',
        fr: 'Confirmez le mot de passe pour continuer',
    },
    'panos_lab.failed': {
        en: 'The check could not verify an active configuration. Check the certificate, permissions and address.',
        pt_BR: 'O ensaio não conseguiu validar uma configuração ativa. Confira o certificado, as permissões e o endereço.',
        es: 'La prueba no pudo verificar una configuración activa. Comprueba el certificado, los permisos y la dirección.',
        fr: 'La vérification n’a pas pu confirmer de configuration active. Vérifiez le certificat, les permissions et l’adresse.',
    },
    'panos_lab.result': {
        en: 'Active configuration verified · {{bytes}} bytes',
        pt_BR: 'Configuração ativa verificada · {{bytes}} bytes',
        es: 'Configuración activa verificada · {{bytes}} bytes',
        fr: 'Configuration active vérifiée · {{bytes}} octets',
    },
});
