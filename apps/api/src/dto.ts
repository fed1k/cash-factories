/** Request bodies, validated by the global ValidationPipe (class-validator). */
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class CreateGameDto {
  @IsOptional() @IsInt() @Min(0) @Max(2_147_483_647)
  seed?: number;
}

export class PurchaseItemDto {
  @IsString() productId: string;
  @IsInt() @Min(0) @Max(1000) qty: number;
}

export class PurchaseDto {
  @IsString() locationId: string;
  @ValidateNested({ each: true }) @Type(() => PurchaseItemDto) @ArrayMinSize(1) @ArrayMaxSize(50)
  items: PurchaseItemDto[];
}

export class PriceItemDto {
  @IsString() productId: string;
  @IsInt() @Min(1) @Max(100_000) price: number;
}

export class SetPricesDto {
  @IsString() locationId: string;
  @ValidateNested({ each: true }) @Type(() => PriceItemDto) @ArrayMinSize(1) @ArrayMaxSize(50)
  prices: PriceItemDto[];
}

export class AutomationDto {
  @IsOptional() @IsBoolean() autoReorder?: boolean;
  @IsOptional() @IsBoolean() autoPricing?: boolean;
}

export class OpenLocationDto {
  @IsOptional() @IsString() @MaxLength(60) name?: string;
}

export class OverrideParamDto {
  @IsNumber() value: number;
}

export class UpdateConfigDto {
  @IsOptional() @IsNumber() lrTrend?: number;
  @IsOptional() @IsNumber() lrWeekday?: number;
  @IsOptional() @IsNumber() deadBand?: number;
  @IsOptional() @IsNumber() errorClamp?: number;
  @IsOptional() @IsNumber() stockoutUplift?: number;
  @IsOptional() @IsNumber() safetyStep?: number;
  @IsOptional() @IsNumber() markupStep?: number;
}

export class ResetDto {
  @IsOptional() @IsString() locationId?: string;
  @IsOptional() @IsString() productId?: string;
}
