class BaseMetadata {
  readonly #id: string;
  constructor(idInput: string) {
    this.#id = idInput;
  }

  get id(): string {
    return this.#id;
  }
}

export default BaseMetadata;
