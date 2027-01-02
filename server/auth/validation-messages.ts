const messages = {
    en: {
        ip: 'The :attribute field must be a valid IP address.',
        integer: 'The :attribute field must be an integer.',
        between: 'The :attribute field must be between :min and :max.',

        url: 'The :attribute field must be a valid URL.',
        boolean: 'The :attribute field must be true or false.',
        regex: 'The :attribute field format is invalid.',
        alpha_dash:
            'The :attribute field may only contain letters, numbers, dashes, and underscores.',
        unique: 'The :attribute has already been taken.',
        exists: 'The selected :attribute is invalid.',
        current_password: 'The password is incorrect.',
        required: 'The :attribute field is required.',
        string: 'The :attribute field must be a string.',
        confirmed: 'The :attribute field confirmation does not match.',
        email: 'The :attribute field must be a valid email address.',
        max: 'The :attribute field must not be greater than :max characters.',
        min: 'The :attribute field must be at least :min characters.',
        'password.letters': 'The :attribute must contain at least one letter.',
        'password.mixed':
            'The :attribute must contain at least one uppercase and one lowercase letter.',
        'password.numbers': 'The :attribute must contain at least one number.',
        'password.symbols': 'The :attribute must contain at least one symbol.',
        'password.uncompromised':
            'The given :attribute has appeared in a data leak. Please choose a different :attribute.',
        attributes: {
            name: 'name',
            email: 'email address',
            password: 'password',
            password_confirmation: 'password confirmation',
            current_password: 'current password',
            locale: 'language',
            file: 'file',
        },
    },
    pt_BR: {
        ip: 'O campo :attribute deve ser um endereço IP válido.',
        integer: 'O campo :attribute deve ser um número inteiro.',
        between: 'O campo :attribute deve estar entre :min e :max.',

        url: 'O campo :attribute deve conter uma URL válida.',
        boolean: 'O campo :attribute deve ser verdadeiro ou falso.',
        regex: 'O formato do campo :attribute é inválido.',
        alpha_dash:
            'O campo :attribute deve conter apenas letras, números, hífens e sublinhados.',
        unique: 'Este valor de :attribute já está em uso.',
        exists: 'O valor selecionado para :attribute é inválido.',
        current_password: 'A senha está incorreta.',
        required: 'O campo :attribute é obrigatório.',
        string: 'O campo :attribute deve conter um texto.',
        confirmed: 'A confirmação do campo :attribute não corresponde.',
        email: 'O campo :attribute deve conter um endereço de e-mail válido.',
        max: 'O campo :attribute não deve ter mais que :max caracteres.',
        min: 'O campo :attribute deve ter pelo menos :min caracteres.',
        'password.letters':
            'O campo :attribute deve conter pelo menos uma letra.',
        'password.mixed':
            'O campo :attribute deve conter pelo menos uma letra maiúscula e uma minúscula.',
        'password.numbers':
            'O campo :attribute deve conter pelo menos um número.',
        'password.symbols':
            'O campo :attribute deve conter pelo menos um símbolo.',
        'password.uncompromised':
            'O campo :attribute apareceu em um vazamento de dados. Escolha outro valor.',
        attributes: {
            name: 'nome',
            email: 'endereço de e-mail',
            password: 'senha',
            password_confirmation: 'confirmação da senha',
            current_password: 'senha atual',
            locale: 'idioma',
            file: 'arquivo',
        },
    },
    es: {
        ip: 'El campo :attribute debe ser una dirección IP válida.',
        integer: 'El campo :attribute debe ser un número entero.',
        between: 'El campo :attribute debe estar entre :min y :max.',

        url: 'El campo :attribute debe contener una URL válida.',
        boolean: 'El campo :attribute debe ser verdadero o falso.',
        regex: 'El formato del campo :attribute no es válido.',
        alpha_dash:
            'El campo :attribute solo puede contener letras, números, guiones y guiones bajos.',
        unique: 'Este valor de :attribute ya está en uso.',
        exists: 'El valor seleccionado para :attribute no es válido.',
        current_password: 'La contraseña es incorrecta.',
        required: 'El campo :attribute es obligatorio.',
        string: 'El campo :attribute debe contener texto.',
        confirmed: 'La confirmación del campo :attribute no coincide.',
        email: 'El campo :attribute debe contener un correo electrónico válido.',
        max: 'El campo :attribute no debe superar :max caracteres.',
        min: 'El campo :attribute debe tener al menos :min caracteres.',
        'password.letters':
            'El campo :attribute debe contener al menos una letra.',
        'password.mixed':
            'El campo :attribute debe contener al menos una letra mayúscula y una minúscula.',
        'password.numbers':
            'El campo :attribute debe contener al menos un número.',
        'password.symbols':
            'El campo :attribute debe contener al menos un símbolo.',
        'password.uncompromised':
            'El campo :attribute apareció en una filtración de datos. Elige otro valor.',
        attributes: {
            name: 'nombre',
            email: 'correo electrónico',
            password: 'contraseña',
            password_confirmation: 'confirmación de contraseña',
            current_password: 'contraseña actual',
            locale: 'idioma',
            file: 'archivo',
        },
    },
} as const;

export type ValidationRule = Exclude<keyof typeof messages.en, 'attributes'>;

export function validationMessage(
    locale: string,
    field: string,
    rule: ValidationRule,
    bound = 0,
    upperBound = bound,
): string {
    const text = messages[locale as keyof typeof messages] ?? messages.en;
    const attribute =
        text.attributes[field as keyof typeof text.attributes] ??
        field.replaceAll('_', ' ');

    return text[rule]
        .replaceAll(':attribute', attribute)
        .replaceAll(':max', String(upperBound))
        .replaceAll(':min', String(bound));
}
