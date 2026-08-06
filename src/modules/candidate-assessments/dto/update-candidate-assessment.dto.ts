import { PartialType } from '@nestjs/swagger';
import { CreateCandidateAssessmentDto } from './create-candidate-assessment.dto';

export class UpdateCandidateAssessmentDto extends PartialType(CreateCandidateAssessmentDto) {}
