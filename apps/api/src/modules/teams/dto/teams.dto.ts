import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateTeamDto {
  @ApiProperty({ example: 'Platform Engineering' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ example: 'Core infrastructure and API services' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional({ example: 'Platform & Reliability' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated team charter' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class AddTeamMemberDto {
  @ApiProperty({ description: 'OrganizationMembership ID within the same organization' })
  @IsUUID()
  membershipId!: string;
}
