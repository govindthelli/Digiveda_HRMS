import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsUrl,
  ArrayMinSize,
  IsNotEmpty,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PostType } from '@prisma/client';

// Only http(s) URLs are accepted for any field that is later rendered into an
// anchor href, to defend against javascript:/data: URI injection (stored XSS).
const HTTP_URL_OPTIONS = { require_protocol: true, protocols: ['http', 'https'] };

export const SOCIAL_GROUP_CATEGORIES = [
  'INTEREST',
  'PROJECT',
  'DEPARTMENT',
  'COMMUNITY',
  'KNOWLEDGE',
  'QNA',
] as const;
export type SocialGroupCategory = (typeof SOCIAL_GROUP_CATEGORIES)[number];

export const SOCIAL_GROUP_MEMBER_ROLES = ['ADMIN', 'MODERATOR', 'MEMBER'] as const;
export type SocialGroupMemberRole = (typeof SOCIAL_GROUP_MEMBER_ROLES)[number];

// ===== Posts =====

export class CreateSocialPostDto {
  @IsString()
  authorId: string;

  @IsString()
  @IsNotEmpty()
  content: string;

  @IsOptional()
  @IsEnum(PostType)
  postType?: PostType;

  @IsOptional()
  @IsArray()
  @IsUrl(HTTP_URL_OPTIONS, { each: true })
  mediaUrls?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  hashtags?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mentions?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @IsString({ each: true })
  pollOptions?: string[];

  @IsOptional()
  @IsDateString()
  pollEndsAt?: string;

  @IsOptional()
  @IsDateString()
  eventDate?: string;

  @IsOptional()
  @IsString()
  eventLocation?: string;

  @IsOptional()
  @IsString()
  groupId?: string;
}

export class UpdateSocialPostDto {
  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPinned?: boolean;
}

// ===== Comments =====

export class CreateSocialCommentDto {
  @IsString()
  postId: string;

  @IsString()
  authorId: string;

  @IsString()
  content: string;

  @IsOptional()
  @IsString()
  parentId?: string;
}

// ===== Likes =====

export class ToggleLikeDto {
  @IsString()
  postId: string;

  @IsString()
  employeeId: string;

  @IsOptional()
  @IsString()
  emoji?: string;
}

export class VotePollDto {
  @IsString()
  postId: string;

  @IsString()
  employeeId: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  optionIndex: number;
}

// ===== Groups =====

export class CreateSocialGroupDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsIn(SOCIAL_GROUP_CATEGORIES)
  category?: SocialGroupCategory;

  @IsOptional()
  @IsUrl(HTTP_URL_OPTIONS)
  imageUrl?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;

  @IsString()
  createdById: string;
}

export class UpdateSocialGroupDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isPublic?: boolean;
}

export class JoinGroupDto {
  @IsString()
  groupId: string;

  @IsString()
  employeeId: string;

  @IsOptional()
  @IsIn(SOCIAL_GROUP_MEMBER_ROLES)
  role?: SocialGroupMemberRole;
}
