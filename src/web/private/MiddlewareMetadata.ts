import BaseMetadata from '../../private/BaseMetadata.ts';

class MiddlewareMetadata extends BaseMetadata {
  #shouldDeployLate: boolean = false;

  setShouldDeployLate(shouldDeployLate: boolean): this {
    this.#shouldDeployLate = shouldDeployLate;
    return this;
  }

  get shouldDeployLate(): boolean {
    return this.#shouldDeployLate;
  }
}

export default MiddlewareMetadata;
