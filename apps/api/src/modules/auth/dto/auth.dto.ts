import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'alice@flowdesk.dev' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'StrongPassphrase!2026', minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ example: 'Alice Mercer', minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'alice@flowdesk.dev' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'StrongPassphrase!2026' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class PasswordResetRequestDto {
  @ApiProperty({ example: 'alice@flowdesk.dev' })
  @IsEmail()
  email!: string;
}

export class PasswordResetConfirmDto {
  @ApiProperty({ minLength: 32 })
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  token!: string;

  @ApiProperty({ example: 'NewStrongPassphrase!2026', minLength: 10, maxLength: 128 })
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  newPassword!: string;
}
