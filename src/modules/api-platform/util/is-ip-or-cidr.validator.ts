import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { isValidIpOrCidr } from './ip-allowlist.util';

@ValidatorConstraint({ name: 'isIpOrCidrArray', async: false })
export class IsIpOrCidrArrayConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined || value === null) {
      return true;
    }
    if (!Array.isArray(value)) {
      return false;
    }
    return value.every(entry => typeof entry === 'string' && isValidIpOrCidr(entry));
  }

  defaultMessage(args: ValidationArguments): string {
    return `${args.property} must contain only valid IP addresses or CIDR ranges (e.g. 192.168.1.1, 10.0.0.0/24)`;
  }
}

/**
 * Validates that every element of a string array is a well-formed IPv4/IPv6
 * address or CIDR range. Rejects malformed allowlist entries at creation so the
 * stored allowlist cannot silently fail to match at enforcement time.
 */
export function IsIpOrCidrArray(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsIpOrCidrArrayConstraint,
    });
  };
}
