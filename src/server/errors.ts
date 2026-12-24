export class NotFound extends Error {}
export class Forbidden extends Error {}

/** Lo que se pidió choca con las reglas. La pantalla traduce el código. */
export class Conflict extends Error {
    readonly code: string;
    constructor(code: string) {
        super(code);
        this.code = code;
    }
}
